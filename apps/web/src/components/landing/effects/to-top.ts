import { onScroll } from './scroll'

/** The button back to the top: in its corner from the end of the first screen to the end of the page. */
export function startToTop(button: HTMLElement, calm: boolean): { stop(): void } {
  const end = new AbortController()
  const { signal } = end
  const first = document.querySelector<HTMLElement>('.lp-room')
  const title = document.getElementById('landing-title')
  if (!first || !title) return { stop() {} }
  onScroll(signal, () => {
    button.toggleAttribute('data-shown', first.getBoundingClientRect().bottom < innerHeight * 0.4)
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
