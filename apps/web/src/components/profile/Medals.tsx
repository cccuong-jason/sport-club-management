import { ICONS } from '@/components/icons/icons'
import { matchSign } from './signs'

/** `sport`: whose matches were counted; without it, those of all sports. */
export type Medal = { id: string; label: string; sport?: string; note?: string }

function lookOf({ id, sport }: Medal) {
  if (id.startsWith('matches')) return { metal: 'gold', sign: matchSign(sport) }
  if (id.startsWith('punctual')) return { metal: 'silver', sign: ICONS.time }
  return { metal: 'green', sign: ICONS.safe }
}

/** Medals earned in confirmed matches (core config/player-badges.json). */
export function Medals({ medals, label }: { medals: Medal[]; label: string }) {
  if (medals.length === 0) return null
  return (
    <ul className="medals" aria-label={label}>
      {medals.map((m) => {
        const { metal, sign } = lookOf(m)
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
              <path className="medal-sign" transform="translate(33 68) scale(2.25)" d={sign} />
            </svg>
            {m.label}
            {m.note && <small>{m.note}</small>}
          </li>
        )
      })}
    </ul>
  )
}
