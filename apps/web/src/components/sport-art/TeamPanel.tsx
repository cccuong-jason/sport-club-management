import type { ReactNode } from 'react'
import { SportBall, SportCourt, sportStyle } from './SportArt'

/**
 * A team, or a sport the player plays: the sport's court across the top with the ball over its
 * curved edge, then the name on the sport's tint. `cover` is an optional link or button over the
 * whole panel, so the panel itself never sits inside an interactive element.
 */
export function TeamPanel({
  sport,
  sportLabel,
  note,
  name,
  label,
  cover,
  children,
}: {
  sport: string
  sportLabel: string
  /** On the court at the right, e.g. "Selected". */
  note?: string
  name: string
  label: string
  cover?: ReactNode
  children: ReactNode
}) {
  return (
    <article aria-label={label} style={sportStyle(sport)} className="team-panel">
      <SportCourt sport={sport} />
      <SportBall sport={sport} size={132} />
      <p className="team-panel-top">
        <b className="font-semibold">{sportLabel}</b>
        {note && <span>{note}</span>}
      </p>
      <h3 className="team-panel-name">{name}</h3>
      {children}
      {cover}
    </article>
  )
}

/** The class for a panel's `cover` link or button. */
export const panelCoverClass =
  'absolute inset-0 z-10 rounded-card focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-ring'
