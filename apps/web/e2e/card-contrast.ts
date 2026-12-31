import { expect, type Page } from '@playwright/test'

/*
 * Text contrast on the match cards (DESIGN.md section 9). axe skips text over a drawing, and
 * the cards have a picture behind their content, so this measures what is drawn. For each card it records every
 * text box with its colour, hides the text and its underline, screenshots the card at CSS scale and reads the
 * pixels behind each box. A box passes when 90% of the pixels behind it give WCAG AA against the
 * text colour (4.5:1, or 3:1 for large text). Fixed bars are hidden while it measures, so they
 * never sit between a card and the camera.
 */

type Box = {
  x: number
  y: number
  w: number
  h: number
  rgba: [number, number, number, number]
  large: boolean
  text: string
}

export type ContrastFailure = { text: string; ratio: number; needed: number }

/** Match cards, player and team cards. */
const CARDS = '.game-card, .court-card, .mc-card'
const MARK = 'data-contrast-card'

export async function cardTextContrast(page: Page, scope = CARDS): Promise<ContrastFailure[]> {
  // Text is where it stays only once the fonts are in and the entrance has ended (some
  // animations never end: those move a shirt, not text).
  await page.evaluate(async (scope) => {
    await document.fonts.ready
    const ending = document.getAnimations().filter((a) => {
      const target = (a.effect as KeyframeEffect | null)?.target
      return target?.closest(scope) && a.effect?.getComputedTiming().endTime !== Infinity
    })
    await Promise.all(ending.map((a) => a.finished.catch(() => undefined)))
  }, scope)
  const count = await page.evaluate(
    ({ scope, mark }) => {
      // Fixed and sticky bars could cover a card in a screenshot: hide them while measuring.
      for (const el of document.querySelectorAll<HTMLElement>('body *')) {
        const pos = getComputedStyle(el).position
        if ((pos === 'fixed' || pos === 'sticky') && !el.closest(scope)) {
          el.dataset.contrastHidden = el.style.visibility
          el.style.visibility = 'hidden'
        }
      }
      const cards = document.querySelectorAll(scope)
      cards.forEach((c, i) => c.setAttribute(mark, String(i)))
      return cards.length
    },
    { scope, mark: MARK },
  )

  const perCard: Box[][] = []
  for (let i = 0; i < count; i++) {
    const card = page.locator(`[${MARK}="${i}"]`)
    if (!(await card.isVisible())) {
      perCard.push([])
      continue
    }
    perCard.push(
      await card.evaluate((root) => {
        const out: Box[] = []
        const parse = (c: string): [number, number, number, number] | null => {
          const m = c.match(/rgba?\(([^)]+)\)/)
          if (!m) return null
          const [r, g, b, a = '1'] = m[1]!.split(/[ ,/]+/).filter(Boolean)
          return [Number(r), Number(g), Number(b), Number(a)]
        }
        const origin = root.getBoundingClientRect()
        const ruler = document.createElement('canvas').getContext('2d')!
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const text = n.textContent?.trim()
          const el = n.parentElement
          if (!text || !el) continue
          // Nothing in a closed <details> is drawn, though it has a box.
          if (!el.checkVisibility()) continue
          // Screen-reader-only text is clipped to a pixel: nothing to see.
          if (el.closest('.sr-only')) continue
          // The shirts are one picture with a label: the letters on them only repeat it.
          if (el.closest('[data-shirts], .court-shirt')) continue
          // A day that cannot be picked is faint on purpose (WCAG 1.4.3, inactive parts).
          if (el.closest('.cal td > [aria-disabled="true"]')) continue
          const style = getComputedStyle(el)
          if (style.visibility === 'hidden') continue
          const range = document.createRange()
          range.selectNodeContents(n)
          const drawn = range.getBoundingClientRect()
          // A title cut after two lines still has the box of all its lines: only what shows counts.
          let bottom = drawn.bottom
          for (let up: Element | null = el; up && up !== root; up = up.parentElement)
            if (getComputedStyle(up).overflowY !== 'visible')
              bottom = Math.min(bottom, up.getBoundingClientRect().bottom)
          const r = {
            left: drawn.left,
            top: drawn.top,
            width: drawn.width,
            height: bottom - drawn.top,
          }
          // Text in a drawing is painted with its fill, and its size is in the drawing's own units. Its
          // line box reaches over the shapes next to it, so only the height of its letters counts.
          const letters: Element = el
          const drawing =
            letters instanceof SVGTextContentElement
              ? { at: letters.getScreenCTM()!, line: letters.getStartPositionOfChar(0).y }
              : null
          if (drawing) {
            ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
            const ink = ruler.measureText(text)
            r.top = drawing.at.f + drawing.at.d * (drawing.line - ink.actualBoundingBoxAscent)
            r.height = drawing.at.d * (ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent)
          }
          if (r.width < 2 || r.height < 2) continue
          if (style.webkitTextFillColor && parse(style.webkitTextFillColor)?.[3] === 0) continue
          const rgba = parse(drawing ? style.fill : style.color)
          if (!rgba || rgba[3] === 0) continue
          const size = parseFloat(style.fontSize) * (drawing?.at.a ?? 1)
          const bold = Number(style.fontWeight) >= 700
          out.push({
            x: r.left - origin.left,
            y: r.top - origin.top,
            w: r.width,
            h: r.height,
            rgba,
            large: size >= 24 || (bold && size >= 18.66),
            text,
          })
        }
        return out
      }),
    )
  }

  const hide = await page.addStyleTag({
    content: `:is(${scope}) *, :is(${scope}) *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; animation: none !important; transition: none !important; } :is(${scope}) svg text { fill: transparent !important; }`,
  })
  const failures: ContrastFailure[] = []
  for (let i = 0; i < count; i++) {
    const boxes = perCard[i]!
    if (boxes.length === 0) continue
    const card = page.locator(`[${MARK}="${i}"]`)
    const png = await card.screenshot({ scale: 'css', animations: 'disabled' })
    failures.push(
      ...(await page.evaluate(
        async ({ b64, boxes }) => {
          const bitmap = await createImageBitmap(
            await (await fetch(`data:image/png;base64,${b64}`)).blob(),
          )
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(bitmap, 0, 0)
          const lin = (v: number) => {
            const s = v / 255
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
          }
          const lum = (r: number, g: number, b: number) =>
            0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
          const out: { text: string; ratio: number; needed: number }[] = []
          for (const box of boxes) {
            const x = Math.max(0, Math.floor(box.x))
            const y = Math.max(0, Math.floor(box.y))
            const w = Math.min(bitmap.width - x, Math.ceil(box.w))
            const h = Math.min(bitmap.height - y, Math.ceil(box.h))
            // Text cut off by the card's edge is not drawn: nothing to measure.
            if (w < 2 || h < 2) continue
            const px = ctx.getImageData(x, y, w, h).data
            const [fr, fg, fb, fa] = box.rgba
            const ratios: number[] = []
            for (let i = 0; i < px.length; i += 4) {
              const [br, bg, bb] = [px[i]!, px[i + 1]!, px[i + 2]!]
              // A translucent text colour is drawn over what is behind it.
              const tl = lum(
                fr * fa + br * (1 - fa),
                fg * fa + bg * (1 - fa),
                fb * fa + bb * (1 - fa),
              )
              const bl = lum(br, bg, bb)
              ratios.push((Math.max(tl, bl) + 0.05) / (Math.min(tl, bl) + 0.05))
            }
            ratios.sort((a, b) => a - b)
            const ratio = ratios[Math.floor(ratios.length * 0.1)] ?? 0
            const needed = box.large ? 3 : 4.5
            if (ratio < needed)
              out.push({ text: box.text, ratio: Math.round(ratio * 100) / 100, needed })
          }
          return out
        },
        { b64: png.toString('base64'), boxes },
      )),
    )
  }
  await hide.evaluate((el) => el.parentNode?.removeChild(el))
  await page.evaluate((mark) => {
    for (const el of document.querySelectorAll<HTMLElement>('[data-contrast-hidden]')) {
      el.style.visibility = el.dataset.contrastHidden ?? ''
      delete el.dataset.contrastHidden
    }
    for (const el of document.querySelectorAll(`[${mark}]`)) el.removeAttribute(mark)
  }, MARK)
  return failures
}

/** Every text box on the match cards meets AA against the pixels drawn behind it. */
export async function expectCardTextContrast(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  // A court card is taller than a phone's list, which would cut its picture: a tall window shows it whole.
  const usual = page.viewportSize()!
  await page.setViewportSize({ width: usual.width, height: 2000 })
  expect(await cardTextContrast(page)).toEqual([])
  await page.setViewportSize(usual)
  // The action of the chosen card, where a list keeps it in a bar of its own. The camera has moved the
  // cards, and the bar is another one until they rest.
  await expect(async () => expect(await cardTextContrast(page, '.join-dock')).toEqual([])).toPass()
}
