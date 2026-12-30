import { ICONS, type IconId } from '@/components/icons/icons'

export type Medal = { id: string; label: string; note?: string }

const LOOK: { of: RegExp; metal: 'gold' | 'silver' | 'green'; sign: IconId }[] = [
  { of: /^matches/, metal: 'gold', sign: 'ball' },
  { of: /^punctual/, metal: 'silver', sign: 'time' },
]
const lookOf = (id: string) =>
  LOOK.find((l) => l.of.test(id)) ?? { metal: 'green', sign: 'safe' as const }

/** Medals earned in confirmed matches (core config/player-badges.json). */
export function Medals({ medals, label }: { medals: Medal[]; label: string }) {
  if (medals.length === 0) return null
  return (
    <ul className="medals" aria-label={label}>
      {medals.map((m) => {
        const { metal, sign } = lookOf(m.id)
        return (
          <li key={`${m.id}:${m.note ?? ''}`}>
            <svg viewBox="0 0 120 146" aria-hidden>
              <path className="medal-ribbon" d="M30 0H56L70 62H46Z" />
              <path className="medal-ribbon-shade" d="M90 0H64L50 62H74Z" />
              <path
                style={{ fill: `hsl(var(--medal-${metal}))` }}
                d="M60 48L92 62L104 94L90 128L60 142L30 128L16 94L28 62Z"
              />
              <path
                style={{ fill: `hsl(var(--medal-${metal}-shade))` }}
                d="M60 48L28 62L16 94L30 128L60 142Z"
              />
              <path
                className="medal-sign"
                transform="translate(33 68) scale(2.25)"
                d={ICONS[sign]}
              />
            </svg>
            {m.label}
            {m.note && <small>{m.note}</small>}
          </li>
        )
      })}
    </ul>
  )
}
