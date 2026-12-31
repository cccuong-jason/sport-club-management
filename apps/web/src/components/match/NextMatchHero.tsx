import type { VenueStatus } from '@scm/contract'
import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { CourtThing } from '@/components/art/CourtThing'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { Player } from '@/components/brand/Player'
import { Court } from '@/components/brand/Court'
import { Stage } from '@/components/layout/parts'
import { formatDayMonth, formatTime } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { directionsUrl, vnWeekday, weekdayKey } from '@/lib/week'
import {
  AnswerActions,
  AnswerPanel,
  AnswerProvider,
  TeamShirts,
  type Attendance,
} from './AnswerPanel'
import { Distance } from './Distance'
import { ShirtLine } from './Shirts'

export type NextMatch = {
  startsAt: Date
  sport: string
  venue: {
    name: string | null
    location: { lat: number; lng: number } | null
    status: VenueStatus | null
  }
  /** The agreed state in words ("You're in"), said for a game; a match says who it is against. */
  statusLabel: string
  /** Who is coming (ADR 0056); null for a game, where a place is the answer. */
  attendance: Attendance | null
  /** What the organiser asks of the two teams: shirt colour, how to pay. */
  organiserNote: string | null
} & (
  | {
      kind: 'match'
      ownTeam: string
      opponent: string
      /** Players on a side of this pitch; null when the pitch is not known. */
      sideSize: number | null
    }
  | {
      kind: 'game'
      title: string
      hostName: string
      taken: number
      capacity: number
      /** The viewer has one of the places. */
      plays: boolean
    }
)

/**
 * Home's opener (ADR 0062, 0078): the viewer's next agreed match. The stage says when and what,
 * with the viewer on their sport's court; the panel under it says where, who is coming, and holds
 * the answer. A part without data stays out: directions need the pitch's coordinates.
 */
export async function NextMatchHero({
  m,
  now,
  greeting,
  figure = null,
}: {
  m: NextMatch
  now: Date
  /** The line over the title: the player's name and how long it still is. */
  greeting?: ReactNode
  /** The figure the viewer chose for themselves; null for the neutral one. */
  figure?: number | null
}) {
  const [t, tHome, tMatch, locale] = await Promise.all([
    getTranslations('Home.hero'),
    getTranslations('Home'),
    getTranslations('Match'),
    getLocale(),
  ])
  const time = formatTime(m.startsAt, locale)
  const word = dayWord(m.startsAt, now)
  const weekday = tHome(`weekday.${weekdayKey(m.startsAt)}`)
  const days = (m.startsAt.getTime() - now.getTime()) / 86_400_000
  // "This Saturday" only while it cannot be read as next week's.
  const day = word
    ? tMatch(`day.${word}`)
    : days < 6 && vnWeekday(m.startsAt) >= vnWeekday(now)
      ? t('thisWeekday', { weekday })
      : t('onDate', { weekday, date: formatDayMonth(m.startsAt, locale) })
  const venue = m.venue.name ?? tMatch('venueTbc')
  const directions = m.venue.location && directionsUrl(m.venue.location)

  const states = {
    pending: (
      <span className="next-state">
        <Icon upright name="wait" />
        {tHome('next.pending')}
      </span>
    ),
    going: (
      <span className="next-state">
        <Icon upright name="confirmed" />
        {tHome('next.youGo')}
      </span>
    ),
    absent: (
      <span className="next-state">
        <Icon upright name="cancelled" />
        {tHome('next.absent')}
      </span>
    ),
  }
  // The empty kit is the viewer's own place until they say they are coming, or one still free.
  const plays = m.kind === 'game' ? m.plays : m.attendance?.mine === 'going'

  return (
    <AnswerProvider attendance={m.attendance}>
      <section aria-label={tHome('nextMatch')} className="bleed">
        <div className="stage-group" data-focal>
          <Stage
            sport={m.sport}
            picture={
              <>
                <Court sport={m.sport} />
                <div className="stage-figure">
                  {plays ? (
                    <OwnFigure key="player" sport={m.sport} figure={figure} move="play" />
                  ) : m.kind === 'game' && m.taken >= m.capacity ? (
                    <CourtThing id={`${m.title} ${m.startsAt.toISOString()}`} sport={m.sport} />
                  ) : (
                    <Player key="player" sport={m.sport} />
                  )}
                </div>
              </>
            }
            kick={time}
            line={greeting && <span data-hello>{greeting}</span>}
            title={
              m.kind === 'match'
                ? t('against', { day, opponent: m.opponent })
                : t('game', { day, title: m.title })
            }
          />
          <AnswerPanel>
            <div className="next-words">
              <p className="font-semibold">
                {m.kind === 'match'
                  ? t.rich('with', { time, team: m.ownTeam, venue: () => venue })
                  : t.rich('hosted', { time, host: m.hostName, venue: () => venue })}
                {m.venue.location && <Distance {...m.venue.location} separator=", " long />}
              </p>
              {m.kind === 'game' ? (
                <p className="next-shirts" data-status>
                  <ShirtLine
                    places={{ taken: m.taken, capacity: m.capacity, mine: m.plays ? 'in' : null }}
                    label={tMatch('card.places', { taken: m.taken, capacity: m.capacity })}
                    you={t('you')}
                    className="game-shirts"
                  />
                  <b>{t('goingOf', { count: m.taken, size: m.capacity })}</b>
                  <span className="next-state">
                    <Icon upright name="confirmed" />
                    {m.statusLabel}
                  </span>
                </p>
              ) : (
                m.attendance && <TeamShirts size={m.sideSize} states={states} />
              )}
              {m.organiserNote && (
                <p className="panel-text break-words" data-organiser-note>
                  {m.organiserNote}
                </p>
              )}
            </div>
            <AnswerActions
              directions={directions}
              confirmIcon={<Icon name="check" className="size-[1.125rem]" />}
              directionsIcon={<Icon name="directions" className="size-[1.125rem]" />}
            />
          </AnswerPanel>
        </div>
      </section>
    </AnswerProvider>
  )
}
