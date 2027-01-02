import { TRACK, chosenOf, reveal, trackOf } from './tracks'

/**
 * Brings the chosen slot of a long row into sight, and loads the moving thumb unless the reader asked for
 * less motion. Then a choice changes at once: no thumb slides, stretches or is dragged.
 */
export function watch() {
  const less = matchMedia('(prefers-reduced-motion: reduce)')
  let stop: (() => void) | undefined
  let asked = 0
  const motion = () => {
    stop?.()
    stop = undefined
    const mine = ++asked
    if (!less.matches)
      void import('./ride').then(
        (m) => {
          if (mine === asked) stop = m.ride()
        },
        () => {},
      )
  }

  for (const track of document.querySelectorAll<HTMLElement>(TRACK))
    reveal(track, chosenOf(track), 'instant')
  const seen = new MutationObserver((records) => {
    for (const { target } of records) {
      const track = trackOf(target)
      const slot = track && chosenOf(track)
      if (slot?.contains(target)) reveal(track!, slot, less.matches ? 'instant' : 'smooth')
    }
  })
  seen.observe(document.body, {
    subtree: true,
    attributeFilter: ['aria-current', 'aria-pressed', 'aria-selected'],
  })
  motion()
  less.addEventListener('change', motion)
  return () => {
    asked++
    stop?.()
    seen.disconnect()
    less.removeEventListener('change', motion)
  }
}
