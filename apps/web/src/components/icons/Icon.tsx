import { ICONS, leanOf, type IconId } from './icons'

export type { IconId } from './icons'

/**
 * An icon of the app's own set, in the current text colour, 24 px unless a class says otherwise.
 * Always decoration: what it means stands beside it in words, or in the button's label.
 */
export function Icon({
  name,
  upright,
  className,
}: {
  name: IconId
  /** Beside a fact. An icon of an action or a place to go keeps its lean. */
  upright?: boolean
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
      focusable="false"
      data-icon={name}
      className={className}
    >
      <path d={ICONS[name]} transform={upright ? undefined : leanOf(name)} />
    </svg>
  )
}
