/* What every section's effects share (ADR 0081). A section starts and stops its own, so sections can be moved,
 * joined or taken away without touching another one. */

export const between = (a: number, b: number) => a + Math.random() * (b - a)
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

export type Stage = {
  /** Pixels of one unit, and where the picture starts in its section. */
  u: number
  x: number
  y: number
  at(e: PointerEvent): [number, number]
  measure(): void
}

/** The picture covers its section; the stylesheet placed it, this reads where. */
export function stageOf(section: HTMLElement, width: () => number): Stage {
  const el = section.querySelector<HTMLElement>('[data-stage]')!
  const stage: Stage = {
    u: 1,
    x: 0,
    y: 0,
    at(e) {
      const box = section.getBoundingClientRect()
      return [(e.clientX - box.left - stage.x) / stage.u, (e.clientY - box.top - stage.y) / stage.u]
    },
    measure() {
      stage.u = el.offsetWidth / width()
      stage.x = el.offsetLeft
      stage.y = el.offsetTop
    },
  }
  stage.measure()
  return stage
}

/**
 * Runs `frame` only while the section is in view and the tab is shown. `seen` hears it come in by more than a
 * third. Without `frame` (less motion) no frame is ever asked for. What moves has its layers (`data-moves`) from half a
 * screen before: to make them in the frame that first shows the section would hold that frame up.
 */
export function whileSeen(
  section: HTMLElement,
  signal: AbortSignal,
  frame: ((now: number, dt: number) => void) | null,
  seen?: () => void,
): { readonly inView: boolean; hold(on: boolean): void } {
  let inView = false
  let enough = false
  let held = false
  let asked = 0
  let last = 0
  const tick = (now: number) => {
    asked = requestAnimationFrame(tick)
    const dt = Math.min(0.05, Math.max(0, now - last) / 1000)
    last = now
    frame!(now, dt)
  }
  const wake = () => {
    const run = frame !== null && inView && !held && !document.hidden
    if (run && !asked) {
      last = performance.now()
      asked = requestAnimationFrame(tick)
    } else if (!run && asked) {
      cancelAnimationFrame(asked)
      asked = 0
    }
  }
  const view = new IntersectionObserver(
    ([e]) => {
      inView = e!.isIntersecting
      const now = e!.intersectionRatio >= 0.35
      if (now && !enough) seen?.()
      enough = now
      wake()
    },
    { threshold: [0, 0.35] },
  )
  view.observe(section)
  const near = new IntersectionObserver(
    ([e]) => void section.toggleAttribute('data-moves', e!.isIntersecting),
    { rootMargin: '50% 0%' },
  )
  if (frame) near.observe(section)
  document.addEventListener('visibilitychange', wake, { signal })
  signal.addEventListener('abort', () => {
    view.disconnect()
    near.disconnect()
    cancelAnimationFrame(asked)
    section.removeAttribute('data-moves')
  })
  return {
    get inView() {
      return inView
    },
    /** Stands still until it is let go: what a pause button does. */
    hold(on) {
      held = on
      wake()
    },
  }
}
