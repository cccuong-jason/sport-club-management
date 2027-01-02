/* A man and a woman for every sport take turns, one panel at a time; the picture leans to the pointer. */

const TURN_MS = 1100

export function startPanels(section: HTMLElement, calm: boolean): { stop(): void } {
  if (calm) return { stop() {} }
  const end = new AbortController()
  const { signal } = end
  const panels = [...section.querySelectorAll<HTMLElement>('.lp-panel')]
  for (const panel of panels) {
    const lean = (x: number, y: number) => {
      panel.style.setProperty('--mx', x.toFixed(2))
      panel.style.setProperty('--my', y.toFixed(2))
    }
    panel.addEventListener(
      'pointermove',
      (e) => {
        const box = panel.getBoundingClientRect()
        lean((e.clientX - box.left) / box.width - 0.5, (e.clientY - box.top) / box.height - 0.5)
      },
      { signal, passive: true },
    )
    panel.addEventListener('pointerleave', () => lean(0, 0), { signal })
  }

  let timer: ReturnType<typeof setInterval> | undefined
  let inView = false
  let turn = 0
  // A finger's tap leaves `:hover` behind.
  const mouse = matchMedia('(hover: hover) and (pointer: fine)')
  const change = () => {
    // Three further each time, so the change wanders over the wall.
    const panel = panels[(turn += 3) % panels.length]!
    const players = [...panel.querySelectorAll<HTMLImageElement>(':scope > img')]
    const held = panel.matches(':focus-visible') || (mouse.matches && panel.matches(':hover'))
    if (held || players.length < 2 || !players.every((p) => p.complete && p.naturalWidth)) return
    panel.toggleAttribute('data-turned')
  }
  const wake = () => {
    clearInterval(timer)
    timer = inView && !document.hidden ? setInterval(change, TURN_MS) : undefined
  }
  const view = new IntersectionObserver(([e]) => {
    inView = e!.isIntersecting
    wake()
  })
  view.observe(section)
  document.addEventListener('visibilitychange', wake, { signal })
  return {
    stop() {
      end.abort()
      clearInterval(timer)
      view.disconnect()
    },
  }
}
