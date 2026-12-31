import { shirtsOf, type Places } from '@/components/match/Shirts'

/**
 * A small shirt per place: tomato for a player who joined, the sun for the viewer, sand for a free one.
 * Nobody is named. `label` says the numbers for screen readers; put at most one of them in words beside it.
 */
export function PlayerShirts({ label, ...places }: Places & { label: string }) {
  const all = shirtsOf(places)
  return (
    <span
      role="img"
      aria-label={label}
      data-many={all.length > 12 || undefined}
      className="player-shirts"
    >
      {all.map((kind, i) => (
        <svg key={i} viewBox="0 0 24 22" data-shirt={kind === 'next' ? 'open' : kind} aria-hidden>
          <path d="M8 1 1 5l3 6 3-1.5V21h10V9.5L20 11l3-6-7-4c-1 2-2 3-4 3S9 3 8 1z" />
        </svg>
      ))}
    </span>
  )
}
