import { clamp } from './stage'

/*
 * The wall of screens (ADR 0081): each column runs at its own pace, up or down, for ever, faster while the page scrolls,
 * and leans a little towards the pointer. One frame loop, only while the wall is seen and nobody stopped it.
 */

/** Pixels a second; below 0 a column runs down. */
const PACE = [24, -30, 19, -26]
/** How much of the scroll's speed the wall takes on, and the most it may. */
const SHARE = 0.14
const MOST = 240

/** Where a column stands after a step; `length` is one round. Always within one round. */
export function after(at: number, pace: number, push: number, seconds: number, length: number) {
  const next = at + (pace + Math.sign(pace) * push) * seconds
  return length > 0 ? ((next % length) + length) % length : 0
}

export function startShowcase(section: HTMLElement, calm: boolean): { stop(): void } {
  const button = section.querySelector<HTMLButtonElement>('.lp-stop')
  const columns = [...section.querySelectorAll<HTMLElement>('.lp-column')]
  if (calm || !button || !columns.length) return { stop() {} }
  const end = new AbortController()
  const { signal } = end

  // A second round under the first: the wall has no end.
  const firsts = columns.map((column) => {
    const again = [...column.children].map((tile) => tile.cloneNode(true) as HTMLElement)
    column.append(...again)
    return again[0]!
  })
  let rounds: number[] = []
  const measure = () => {
    rounds = columns.map(
      (c, i) => firsts[i]!.offsetTop - (c.firstElementChild as HTMLElement).offsetTop,
    )
  }
  const sizes = new ResizeObserver(measure)
  sizes.observe(columns[0]!)

  const at = columns.map(() => 0)
  const lean = { x: 0, y: 0 }
  const pointer = { x: 0, y: 0 }
  let seen = false
  let stopped = false
  let asked = 0
  let last = 0
  let y = 0
  let push = 0
  const draw = (now: number) => {
    asked = requestAnimationFrame(draw)
    const seconds = clamp((now - last) / 1000, 0.001, 0.05)
    const speed = Math.min(MOST, (Math.abs(scrollY - y) / seconds) * SHARE)
    last = now
    y = scrollY
    push += (speed - push) * (1 - Math.exp(-seconds * 7))
    const near = 1 - Math.exp(-seconds * 4)
    lean.x += (pointer.x - lean.x) * near
    lean.y += (pointer.y - lean.y) * near
    columns.forEach((column, i) => {
      at[i] = after(at[i]!, PACE[i % PACE.length]!, push, seconds, rounds[i]!)
      const deep = 12 + i * 6
      column.style.transform = `translate3d(${(-lean.x * deep).toFixed(1)}px, ${(-at[i]! - lean.y * deep).toFixed(1)}px, 0)`
    })
  }
  const wake = () => {
    cancelAnimationFrame(asked)
    if (!seen || stopped || document.hidden) return
    last = performance.now()
    y = scrollY
    asked = requestAnimationFrame(draw)
  }
  const view = new IntersectionObserver(([e]) => {
    seen = e!.isIntersecting
    wake()
  })
  view.observe(section)
  document.addEventListener('visibilitychange', wake, { signal })
  section.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return
      const b = section.getBoundingClientRect()
      pointer.x = (e.clientX - b.left) / b.width - 0.5
      pointer.y = (e.clientY - b.top) / b.height - 0.5
    },
    { passive: true, signal },
  )
  section.addEventListener('pointerleave', () => Object.assign(pointer, { x: 0, y: 0 }), { signal })
  button.addEventListener(
    'click',
    () => {
      stopped = !stopped
      button.setAttribute('aria-pressed', String(stopped))
      wake()
    },
    { signal },
  )
  button.hidden = false

  return {
    stop() {
      end.abort()
      cancelAnimationFrame(asked)
      view.disconnect()
      sizes.disconnect()
      button.hidden = true
      columns.forEach((column, i) => {
        column.style.removeProperty('transform')
        while (firsts[i]!.nextSibling) firsts[i]!.nextSibling!.remove()
        firsts[i]!.remove()
      })
    },
  }
}
