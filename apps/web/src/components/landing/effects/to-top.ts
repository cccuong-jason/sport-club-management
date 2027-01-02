import { onScroll } from './scroll'

/** The button back to the top: there once the first screen is gone, never on the footer's links. */
export function startToTop(button: HTMLElement, calm: boolean): { stop(): void } {
  const end = new AbortController()
  const { signal } = end
  const first = document.querySelector<HTMLElement>('.lp-room')
  const foot = document.querySelector<HTMLElement>('.lp-foot')
  const title = document.getElementById('landing-title')
  if (!first || !foot || !title) return { stop() {} }
  onScroll(signal, () => {
    const gone = first.getBoundingClientRect().bottom < innerHeight * 0.4
    // Above the footer, as far as there is room under the top bar.
    const up = Math.max(0, innerHeight - foot.getBoundingClientRect().top)
    const most = innerHeight - 9 * parseFloat(getComputedStyle(document.documentElement).fontSize)
    button.style.setProperty('--up', `${-Math.round(up)}px`)
    button.toggleAttribute('data-shown', gone && up < most)
  })
  button.addEventListener(
    'click',
    (e) => {
      e.preventDefault()
      title.tabIndex = -1
      title.focus({ preventScroll: true })
      scrollTo({ top: 0, behavior: calm ? 'instant' : 'smooth' })
    },
    { signal },
  )
  return {
    stop() {
      end.abort()
      button.removeAttribute('data-shown')
    },
  }
}
