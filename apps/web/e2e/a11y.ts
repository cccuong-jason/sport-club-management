import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/** Scrolls the whole page so scroll-triggered reveals finish before checking. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(window.innerHeight / 2))
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y)
      await new Promise((r) => setTimeout(r, 60))
    }
    window.scrollTo(0, 0)
  })
  await page.waitForTimeout(1200)
}

/** At most this long: a page may hold a long scene that does end. */
const MOTION_LIMIT_MS = 5000
const MAX_CHECKS = 4

type Motion = { running: () => Animation[]; seen: boolean }
type MotionWindow = Window & { e2eMotion?: Motion }

/**
 * Waits until every running animation and transition that has an end is over, and from then on
 * notes whether one starts. Endless ones and those driven by scrolling do not count.
 */
async function motionEnded(page: Page) {
  await page.evaluate(async (limit) => {
    const w = window as MotionWindow
    if (!w.e2eMotion) {
      const motion: Motion = {
        running: () =>
          document
            .getAnimations()
            .filter(
              (a) =>
                a.playState === 'running' &&
                a.timeline === document.timeline &&
                a.effect?.getComputedTiming().endTime !== Infinity,
            ),
        seen: false,
      }
      const note = () => (motion.seen ||= motion.running().length > 0)
      document.addEventListener('transitionrun', note, true)
      document.addEventListener('animationstart', note, true)
      w.e2eMotion = motion
    }
    const { running } = w.e2eMotion
    const until = performance.now() + limit
    // One that ends can start the next.
    for (let now = running(); now.length > 0; now = running()) {
      const left = until - performance.now()
      if (left <= 0) break
      await Promise.race([
        // A cancelled one (its element is gone) rejects.
        Promise.allSettled(now.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, left)),
      ])
    }
    w.e2eMotion.seen = false
  }, MOTION_LIMIT_MS)
}

const movedSince = (page: Page) =>
  page.evaluate(() => {
    const motion = (window as MotionWindow).e2eMotion
    return !motion || motion.seen || motion.running().length > 0
  })

/**
 * Fails on serious or critical WCAG 2.x A/AA violations, judged while the page is still: text
 * that fades has a low contrast on the way, which nobody is meant to read. A result read while
 * something moved is read again; the last one counts whatever moves.
 */
export async function expectNoSeriousA11yViolations(page: Page) {
  await settle(page)
  const check = async () => {
    await motionEnded(page)
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  }
  let serious = await check()
  for (let n = 1; n < MAX_CHECKS && serious.length > 0 && (await movedSince(page)); n++)
    serious = await check()
  expect(
    serious.map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes.length} nodes: ${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
    ),
    'axe serious/critical violations',
  ).toEqual([])
}
