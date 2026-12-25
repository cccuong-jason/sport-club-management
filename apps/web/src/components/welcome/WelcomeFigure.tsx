'use client'

import type { ReactNode } from 'react'
import { Player } from '@/components/brand/Player'
import type { Step } from '@/lib/welcome'

/*
 * The one figure of the first questions (ADR 0064): it starts as a shirt with a question mark, and
 * every answer puts something on it until it is the player. How hard they play is the ball's to say. Its own small component, so another
 * drawing can take its place; styles/welcome.css shows and hides the parts.
 */

export type Dressed = {
  step: Step
  sport: string | null
  /** They said where they play. */
  placed: boolean
  name: string
  /** The one they picked for themselves, once it is drawn. */
  own?: ReactNode
}

export function WelcomeFigure({ step, sport, placed, name, own }: Dressed) {
  const last = step === 'name'
  if (last && own) return <span className="welcome-figure">{own}</span>
  const move = step !== 'sports' ? 'stand' : sport ? 'play' : 'look'
  return (
    <span
      // A new pose is a new drawing; the name alone is written on the one that stands there.
      key={`${sport}-${move}`}
      className="welcome-figure"
      data-shorts={sport || last ? '' : undefined}
      data-boots={placed || last ? '' : undefined}
    >
      <Player
        sport={sport}
        move={move}
        name={last ? name : undefined}
        worn={last && name !== ''}
        still={last}
      />
    </span>
  )
}
