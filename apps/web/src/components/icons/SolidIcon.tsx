import { leanOf } from './icons'
import { SOLID, type SolidId } from './solid'

/** The solid state of an icon: something is chosen, or done. */
export function SolidIcon({ name, className }: { name: SolidId; className?: string }) {
  const { f, l }: { f: string; l?: string } = SOLID[name]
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
      <g transform={leanOf(name)}>
        <path d={f} fill="currentColor" fillRule="evenodd" />
        {l && <path d={l} />}
      </g>
    </svg>
  )
}
