/** Checks the built gallery: axe, motion off, contrast, frames per second. `tsx check.ts <out dir>` */
import AxeBuilder from '@axe-core/playwright'
import { chromium, type Page } from '@playwright/test'
import { TEXTURES } from './sheets'

const out = process.argv[2] ?? 'art-out'
const url = `file://${out}/index.html`
const launched = await chromium.launch()
/** tsx names functions with a helper that the page does not have. */
const browser = {
  newPage: async (o?: Parameters<typeof launched.newPage>[0]) => {
    const page = await launched.newPage(o)
    await page.addInitScript({ content: 'globalThis.__name = (f) => f' })
    return page
  },
  newContext: (o?: Parameters<typeof launched.newContext>[0]) => launched.newContext(o),
  close: () => launched.close(),
}

const axe = async (theme: string, width: number) => {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  await page.goto(url)
  if (theme === 'dark') await page.click('#theme')
  const { violations } = await new AxeBuilder({ page }).analyze()
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  const list = violations.map((v) => ` ${v.id} (${v.impact}) ${v.nodes[0]?.target}`).join(';')
  console.log(`axe ${theme} ${width}: ${violations.length} violations${list}; sideways ${over}px`)
  await context.close()
}

const shapes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('svg[data-picture]')].map((s) => s.innerHTML).join(''),
  )
/** With the system's setting on, not even the button moves anything. */
const motionOff = async () => {
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await context.newPage()
  await page.goto(url)
  const before = await shapes(page)
  await page.click('#motion')
  await page.locator('#acts').scrollIntoViewIfNeeded()
  await page.waitForTimeout(700)
  console.log('reduced motion, nothing moved:', before === (await shapes(page)))
  await context.close()
}

/** Text over a pattern: the worst pixel of the ground, without the words. */
const contrast = async (theme: string) => {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  await page.goto(url)
  if (theme === 'dark') await page.click('#theme')
  const swatches = page.locator('[data-texture]')
  const colours = await swatches.evaluateAll((els) => els.map((e) => getComputedStyle(e).color))
  await page.addStyleTag({ content: '[data-texture] p{visibility:hidden}' })
  // Worn paint is never under text.
  const onPage = TEXTURES.filter(([c]) => c !== 'tx-paint')
  for (const [i, colour] of colours.entries()) {
    const png = (await swatches.nth(i).screenshot()).toString('base64')
    const worst = await page.evaluate(
      async ([data, text]) => {
        const img = new Image()
        img.src = `data:image/png;base64,${data}`
        await img.decode()
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d')!
        c.drawImage(img, 0, 0)
        const lum = (rgb: number[]) => {
          const [x, y, z] = rgb.map((v) =>
            v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
          )
          return 0.2126 * x! + 0.7152 * y! + 0.0722 * z!
        }
        const t = lum(
          text!
            .match(/[\d.]+/g)!
            .map(Number)
            .slice(0, 3),
        )
        // Inside the round corners.
        const px = c.getImageData(30, 30, img.width - 60, img.height - 60).data
        let low = 99
        for (let k = 0; k < px.length; k += 4) {
          const l = lum([px[k]!, px[k + 1]!, px[k + 2]!])
          low = Math.min(low, (Math.max(l, t) + 0.05) / (Math.min(l, t) + 0.05))
        }
        return low
      },
      [png, colour] as const,
    )
    const name = i < onPage.length ? onPage[i]![0] : `page ${onPage[i - onPage.length]![0]}`
    console.log(`${worst < 4.5 ? 'LOW' : 'ok '} ${theme} ${name} ${worst.toFixed(2)}:1`)
  }
  await page.close()
}
await Promise.all([
  axe('light', 1440),
  axe('dark', 1440),
  axe('light', 390),
  axe('dark', 390),
  motionOff(),
  contrast('light'),
  contrast('dark'),
])

/** Six moving figures. One at a time, so nothing else takes the processor. */
for (const slow of [1, 4, 6]) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  await page.goto(url)
  await page.evaluate(() => {
    const keep = ['save', 'spike', 'late', 'shoot', 'wave', 'header'].map((k) =>
      document.querySelector<SVGElement>(`[data-picture="act:${k}"]`)!,
    )
    const stage = document.createElement('div')
    stage.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:20px'
    for (const el of keep) el.style.height = '360px'
    stage.append(...keep)
    document.body.replaceChildren(stage)
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow })
  await page.waitForTimeout(300)
  const r = await page.evaluate(
    () =>
      new Promise<{ fps: number; late: number; moved: number }>((done) => {
        const gaps: number[] = []
        let changes = 0
        new MutationObserver((m) => (changes += m.length)).observe(document.body, {
          subtree: true,
          attributes: true,
        })
        const start = performance.now()
        let last = start
        const f = (now: number) => {
          gaps.push(now - last)
          last = now
          if (now - start < 3500) requestAnimationFrame(f)
          else
            done({
              fps: (gaps.length / (now - start)) * 1000,
              late: gaps.filter((g) => g > 20).length,
              moved: Math.round(changes / gaps.length),
            })
        }
        requestAnimationFrame(f)
      }),
  )
  console.log(
    `six figures, CPU ${slow}x slower: ${r.fps.toFixed(1)} fps, ${r.late} late frames, ${r.moved} changes a frame`,
  )
  await page.close()
}
await browser.close()
