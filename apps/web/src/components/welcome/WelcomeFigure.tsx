'use client'

import type { ReactNode } from 'react'
import { Player } from '@/components/brand/Player'
import type { LevelId } from '@/lib/finder'
import type { Step } from '@/lib/welcome'

/*
 * The one figure of the first questions (ADR 0064): it starts as a shirt with a question mark, and
 * every answer puts something on it until it is the player. Its own small component, so another
 * drawing can take its place; styles/welcome.css shows and hides the parts.
 */

/** From a first game to a hard one, as poses that cannot be taken for one another. */
const LEVEL_MOVES = { 1: 'ready', 2: 'reach', 3: 'run', 4: 'play' } as const

export type Dressed = {
  step: Step
  sport: string | null
  /** They said where they play. */
  placed: boolean
  level: LevelId | null
  name: string
  /** The one they picked for themselves, once it is drawn. */
  own?: ReactNode
}

export function WelcomeFigure({ step, sport, placed, level, name, own }: Dressed) {
  const last = step === 'name'
  if (last && own) return <span className="welcome-figure">{own}</span>
  const move =
    step === 'sports' && sport
      ? 'play'
      : step === 'play' && level
        ? LEVEL_MOVES[level]
        : step === 'sports'
          ? 'look'
          : 'stand'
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
        // The pose is the answer: it is held, not played and left.
        still={last || step === 'play'}
      />
    </span>
  )
}
