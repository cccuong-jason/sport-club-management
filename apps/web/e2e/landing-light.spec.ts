import { expect, test, type Page } from '@playwright/test'

/*
 * What makes the landing heavy to draw is counted, never timed (ADR 0097): a time depends on the machine, a mask as large
 * as the screen does not. For times there is scripts/landing-perf.mjs.
 */

/** Scrolls by once, so that every section has started and has its pictures. */
const seeAll = async (page: Page) => {
  await page.goto('/vi')
  await expect(page.locator('.lp-waiting')).toBeAttached()
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
      scrollTo({ top: y, behavior: 'instant' })
      await new Promise((r) => setTimeout(r, 60))
    }
  })
}

test('no filter, no mask as large as a part of the screen and none on what moves', async ({
  page,
}) => {
  await seeAll(page)
  const found = await page.evaluate(() => {
    const out: string[] = []
    const moving = new Set(
      document.getAnimations().map((a) => (a.effect as KeyframeEffect | null)?.target),
    )
    for (const el of document.querySelectorAll<HTMLElement>('.landing-page *'))
      for (const part of [undefined, '::before', '::after']) {
        const css = getComputedStyle(el, part)
        if (css.display === 'none' || (part && css.content === 'none')) continue
        const name = `${el.className || el.tagName}${part ?? ''}`
        if (css.filter !== 'none' || css.backdropFilter !== 'none') out.push(`filter ${name}`)
        const box = part
          ? { width: parseFloat(css.width), height: parseFloat(css.height) }
          : el.getBoundingClientRect()
        const share = (Math.min(box.width, innerWidth) * box.height) / (innerWidth * innerHeight)
        if (css.mixBlendMode !== 'normal' && share > 0.1) out.push(`blend ${name}`)
        if (css.maskImage === 'none') continue
        if (share > 0.2) out.push(`mask ${name} ${share.toFixed(2)}`)
        if (moving.has(el) && !part) out.push(`moving mask ${name}`)
      }
    return out
  })
  expect(found).toEqual([])
})
