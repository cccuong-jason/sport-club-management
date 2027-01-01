import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { CourtThing } from '@/components/art/CourtThing'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { Player } from '@/components/brand/Player'
import { PlayerShirts } from '@/components/game/PlayerShirts'
import { Icon } from '@/components/icons/Icon'
import { formatDayMonth, formatTime, formatWeekdayName } from '@/lib/format'
import { directionsUrl } from '@/lib/week'
import { AnswerActions, AnswerProvider, TeamShirts, type Attendance } from './AnswerPanel'
import { Distance } from './Distance'
import { wholeName } from '@/lib/venue-name'

export type NextMatch = {
  startsAt: Date
  sport: string
  venue: { name: string | null; location: { lat: number; lng: number } | null }
  /** Who is coming (ADR 0056); null for a game, where a place is the answer. */
  attendance: Attendance | null
  /** What the organiser asks of the two teams: shirt colour, how to pay. */
  organiserNote: string | null
} & (
  | {
      kind: 'match'
      opponent: string
      /** Players on a side of this pitch; null when the pitch is not known. */
      sideSize: number | null
    }
  | {
      kind: 'game'
      title: string
      taken: number
      capacity: number
      /** The viewer has one of the places. */
      plays: boolean
    }
)

/** The green field of Home's first panel: its words, and on the right who stands on the grass. */
export function NextField({ figure, children }: { figure: ReactNode; children: ReactNode }) {
  return (
    <div className="next-game" data-hello>
      <div className="next-figure">{figure}</div>
      {children}
    </div>
  )
}

/**
 * Home's opener (ADR 0062, 0080): the viewer's next agreed game. One calendar page holds the day, the date,
 * the hour and how long it still is; beside it what it is, where, who comes, and the answer or the way there.
 * A part without data stays out: directions need the pitch's coordinates.
 */
export async function NextMatchHero({
  m,
  until,
  figure = null,
}: {
  m: NextMatch
  /** The page's last line: how long it still is. */
  until: ReactNode
  /** The figure the viewer chose for themselves; null for the neutral one. */
  figure?: number | null
}) {
  const [t, tHome, tMatch, locale] = await Promise.all([
    getTranslations('Home.hero'),
    getTranslations('Home'),
    getTranslations('Match'),
    getLocale(),
  ])
  const directions = m.venue.location && directionsUrl(m.venue.location)
  // The empty kit is the viewer's own place until they say they are coming, or one still free.
  const plays = m.kind === 'game' ? m.plays : m.attendance?.mine === 'going'

  return (
    <AnswerProvider attendance={m.attendance}>
      <section aria-label={tHome('nextMatch')} data-focal>
        <NextField
          figure={
            plays ? (
              <OwnFigure key="player" sport={m.sport} figure={figure} move="play" />
            ) : m.kind === 'game' && m.taken >= m.capacity ? (
              <CourtThing id={`${m.title} ${m.startsAt.toISOString()}`} sport={m.sport} />
            ) : (
              <Player key="player" sport={m.sport} />
            )
          }
        >
          <div className="next-page">
            <div data-page>
              <p className="next-day">
                <span>{formatWeekdayName(m.startsAt, locale)}</span>
                <span>{formatDayMonth(m.startsAt, locale)}</span>
              </p>
              <p className="next-hour" data-kick>
                {formatTime(m.startsAt, locale)}
              </p>
              <p className="next-until">{until}</p>
            </div>
          </div>
          <div className="next-words">
            <h1>{m.kind === 'match' ? t('against', { opponent: m.opponent }) : m.title}</h1>
            <p className="game-place">
              <Icon name="place" upright />
              <span>
                {wholeName(m.venue.name ?? tMatch('venueTbc'))}
                {m.venue.location && <Distance {...m.venue.location} separator=", " />}
              </span>
            </p>
            {m.kind === 'game' ? (
              <p className="game-shirts-line" data-status>
                <PlayerShirts
                  taken={m.taken}
                  capacity={m.capacity}
                  mine={m.plays ? 'in' : null}
                  label={tMatch('card.places', { taken: m.taken, capacity: m.capacity })}
                />
                <span>
                  {m.plays ? t('youAnd', { count: m.taken - 1 }) : t('going', { count: m.taken })}
                </span>
              </p>
            ) : (
              m.attendance && <TeamShirts size={m.sideSize} />
            )}
            {m.organiserNote && (
              <p className="next-note" data-organiser-note>
                {m.organiserNote}
              </p>
            )}
            <AnswerActions
              directions={directions}
              confirmIcon={<Icon name="check" className="size-[1.125rem]" />}
              directionsIcon={<Icon name="directions" className="size-[1.125rem]" />}
            />
          </div>
        </NextField>
      </section>
    </AnswerProvider>
  )
}
