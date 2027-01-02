import { clamp } from './stage'

/** A strength flies from its button to its line on the card, and the card leans to the pointer. */
export function startStrengths(
  box: HTMLElement,
  calm: boolean,
  card: { clear: () => void; give: (i: number) => void },
): { stop(): void; fly(skill: string, line: number): void } {
  const end = new AbortController()
  const timers: ReturnType<typeof setTimeout>[] = []
  const pc = box.querySelector<HTMLElement>('.lp-pc')!
  if (calm) return { stop() {}, fly() {} }

  card.clear()
  const view = new IntersectionObserver(
    ([e]) => {
      if (!e!.isIntersecting) return
      view.disconnect()
      for (const i of [0, 1, 2]) timers.push(setTimeout(() => card.give(i), 700 + i * 850))
    },
    { threshold: 0.5 },
  )
  view.observe(pc)
  box.parentElement!.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return
      const b = pc.getBoundingClientRect()
      const turn = (at: number, most: number) =>
        `${clamp(at * 2 * most, -most, most).toFixed(1)}deg`
      pc.style.setProperty('--ry', turn((e.clientX - b.left) / b.width - 0.5, 8))
      pc.style.setProperty('--rx', turn(0.5 - (e.clientY - b.top) / b.height, 5))
    },
    { passive: true, signal: end.signal },
  )

  return {
    fly(skill, line) {
      const from = box.querySelector<HTMLElement>(`[data-skill='${skill}']`)
      if (!from) return
      const word = document.createElement('b')
      word.className = 'lp-fly'
      word.ariaHidden = 'true'
      // The picture goes along.
      word.append(...from.cloneNode(true).childNodes)
      // After React has drawn the new line.
      requestAnimationFrame(() => {
        const to = box.querySelector<HTMLElement>(`[data-line='${line}']`)
        if (!to || end.signal.aborted) return
        const a = from.getBoundingClientRect()
        const b = to.getBoundingClientRect()
        word.style.left = `${a.left}px`
        word.style.top = `${a.top}px`
        const x = b.left - a.left
        const y = b.top - a.top
        box.append(word)
        to.style.visibility = 'hidden'
        const flight = word.animate(
          [
            { transform: 'none' },
            {
              transform: `translate(${x / 2}px, ${y / 2 - 90}px) rotate(-8deg) scale(1.25)`,
              offset: 0.5,
            },
            { transform: `translate(${x}px, ${y}px) scale(0.95)` },
          ],
          { duration: 620, easing: 'cubic-bezier(0.4, 0, 0.3, 1)' },
        )
        const land = () => {
          word.remove()
          to.style.visibility = ''
          to.dataset.landed = ''
        }
        flight.onfinish = flight.oncancel = land
        // It was measured on the window: a scroll would leave it behind.
        addEventListener('scroll', () => flight.cancel(), {
          once: true,
          passive: true,
          signal: end.signal,
        })
      })
    },
    stop() {
      end.abort()
      view.disconnect()
      timers.forEach(clearTimeout)
    },
  }
}
