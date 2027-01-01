/** The scenes that the scroll tells: the same condition stands in styles/landing. A still page has none of it. */
export const SCENES =
  '(scripting: enabled) and (prefers-reduced-motion: no-preference) and (min-height: 40em)'

/** Three steps less hard at both ends. */
export const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
export const mix = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Draws after a scroll or a new size, once per frame, and sleeps in between. `draw` answers whether it
 * wants another frame although nobody scrolled.
 */
export function onScroll(signal: AbortSignal, draw: (now: number) => boolean | void): () => void {
  let asked = 0
  const wake = () => {
    if (!asked && !document.hidden && !signal.aborted) asked = requestAnimationFrame(run)
  }
  const run = (now: number) => {
    asked = 0
    if (draw(now)) wake()
  }
  for (const event of ['scroll', 'resize'] as const)
    addEventListener(event, wake, { passive: true, signal })
  document.addEventListener('visibilitychange', wake, { signal })
  signal.addEventListener('abort', () => cancelAnimationFrame(asked))
  wake()
  return wake
}
