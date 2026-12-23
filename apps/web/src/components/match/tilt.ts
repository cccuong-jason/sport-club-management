/*
 * A card leans towards the mouse and its foil moves (styles/game-card.css reads the variables).
 * Loaded by CardRow when a mouse first enters a row; never on touch or with reduced motion.
 */
const VARS = ['--rx', '--ry', '--bx', '--by', '--foil', '--shine']

export function tilt(row: HTMLElement) {
  const cardAt = (e: Event) => (e.target as Element).closest<HTMLElement>('.game-card')
  const move = (e: PointerEvent) => {
    const card = cardAt(e)
    if (!card || e.pointerType !== 'mouse') return
    const box = card.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width - 0.5
    const y = (e.clientY - box.top) / box.height - 0.5
    const values = [
      `${-y * 10}deg`,
      `${x * 13}deg`,
      `${x * 16}px`,
      `${y * 14}px`,
      '0.75',
      `${50 + x * 90}%`,
    ]
    VARS.forEach((name, i) => card.style.setProperty(name, values[i]!))
  }
  const out = (e: PointerEvent) => {
    const card = cardAt(e)
    if (card && !card.contains(e.relatedTarget as Node | null))
      for (const name of VARS) card.style.removeProperty(name)
  }
  row.addEventListener('pointermove', move)
  row.addEventListener('pointerout', out)
  return () => {
    row.removeEventListener('pointermove', move)
    row.removeEventListener('pointerout', out)
  }
}
