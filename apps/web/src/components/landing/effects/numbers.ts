import { clamp, whileSeen } from './stage'

/* The three numbers come in once (ADR 0085): a fade and a rise in the stylesheet, and the count here. */

/** Seconds: between two columns, and of one count. */
export const STEP = 0.11
export const COUNT = 0.9
/** Below this a count is over before it is seen. */
const SMALL = 20

/** What column `i` shows `t` seconds after the band came into view: from four fifths up to the number itself. */
export function shownAt(value: number, i: number, t: number): number {
  const part = clamp((t - i * STEP) / COUNT, 0, 1)
  if (value < SMALL || part === 1) return value
  return Math.round(value * (0.8 + 0.2 * (1 - (1 - part) ** 3)))
}

export function startNumbers(section: HTMLElement, calm: boolean): { stop(): void } {
  const box = section.getBoundingClientRect()
  // Seen already, or no motion wanted: it stands as the server drew it.
  if (calm || (box.top < innerHeight && box.bottom > 0)) return { stop() {} }
  const end = new AbortController()
  const format = new Intl.NumberFormat(section.closest<HTMLElement>('[lang]')?.lang || 'vi')
  const counts = [...section.querySelectorAll<HTMLElement>('[data-value]')].map((el) => ({
    el,
    value: Number(el.dataset.value),
  }))
  const show = (t: number) =>
    counts.forEach(({ el, value }, i) => {
      const text = format.format(shownAt(value, i, t))
      if (el.textContent !== text) el.textContent = text
    })
  let t = -1
  section.dataset.move = 'wait'
  whileSeen(
    section,
    end.signal,
    (_, dt) => {
      if (t < 0) return
      t += dt
      show(t)
      if (t >= COUNT + STEP * counts.length) end.abort()
    },
    () => {
      if (t >= 0) return
      t = 0
      section.dataset.move = 'go'
    },
  )
  return {
    stop() {
      end.abort()
      show(Infinity)
      delete section.dataset.move
    },
  }
}
