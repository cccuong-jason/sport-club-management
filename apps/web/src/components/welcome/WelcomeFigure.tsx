'use client'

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

/** The small picture on a level's button: the pose the figure takes when it is chosen. */
export function LevelPicture({ level, sport }: { level: LevelId; sport: string | null }) {
  return <Player sport={sport} move={LEVEL_MOVES[level]} still className="welcome-pose" />
}

export type Dressed = {
  step: Step
  sport: string | null
  /** They said where they play. */
  placed: boolean
  level: LevelId | null
  name: string
}

export function WelcomeFigure({ step, sport, placed, level, name }: Dressed) {
  const last = step === 'name'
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
