import type { VenueStatus } from '@scm/contract'
import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { CourtThing } from '@/components/art/CourtThing'
import { OwnFigure } from '@/components/brand/OwnFigure'
import { Player } from '@/components/brand/Player'
import { SportHero } from '@/components/sport-art/SportHero'
import { formatDayMonth, formatTime } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { directionsUrl, vnWeekday, weekdayKey } from '@/lib/week'
import { AnswerActions, AnswerProvider, TeamShirts, type Attendance } from './AnswerPanel'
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
 * Home's opener (ADR 0059, 0062): the viewer's next agreed match on its own sport's picture. The giant
 * kick-off time is decoration: the sentence under it says the time again. A
 * part without data stays out: directions need the pitch's coordinates.
 */
export async function NextMatchHero({
  m,
  now,
  greeting,
  figure = null,
  heading: Heading = 'h1',
}: {
  m: NextMatch
  now: Date
  /** The line over the title: the player's name and how long it still is. */
  greeting?: ReactNode
  /** The figure the viewer chose for themselves; null for the neutral one. */
  figure?: number | null
  /** The gallery shows several on one page. */
  heading?: 'h1' | 'h3'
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

  return (
    <AnswerProvider attendance={m.attendance}>
      <SportHero
        sport={m.sport}
        kick={time}
        // The empty kit is the viewer's own place until they say they are coming, or one still free.
        figures={
          (m.kind === 'game' ? m.plays : m.attendance?.mine === 'going') ? (
            <OwnFigure key="player" sport={m.sport} figure={figure} move="play" />
          ) : m.kind === 'game' && m.taken >= m.capacity ? (
            <CourtThing id={`${m.title} ${m.startsAt.toISOString()}`} sport={m.sport} />
          ) : (
            <Player key="player" sport={m.sport} />
          )
        }
        aria-label={tHome('nextMatch')}
      >
        <div data-focal>
          {greeting && (
            <p className="hero-hello" data-hello>
              {greeting}
            </p>
          )}
          <Heading className="hero-title">
            {m.kind === 'match'
              ? t('against', { day, opponent: m.opponent })
              : t('game', { day, title: m.title })}
          </Heading>
          <p className="hero-line">
            {m.kind === 'match'
              ? t.rich('with', { time, team: m.ownTeam, venue: () => venue })
              : t.rich('hosted', { time, host: m.hostName, venue: () => venue })}
            {m.venue.location && <Distance {...m.venue.location} separator=", " long />}
          </p>
          {m.kind === 'game' ? (
            <p className="hero-shirts" data-status>
              <ShirtLine
                places={{
                  taken: m.taken,
                  capacity: m.capacity,
                  mine: m.plays ? 'in' : null,
                }}
                label={tMatch('card.places', { taken: m.taken, capacity: m.capacity })}
                you={t('you')}
              />
              <b>{t('goingOf', { count: m.taken, size: m.capacity })}</b>
              <span className="hero-state">
                <Icon upright name="confirmed" />
                {m.statusLabel}
              </span>
            </p>
          ) : (
            m.attendance && (
              <TeamShirts
                size={m.sideSize}
                states={{
                  pending: (
                    <span className="hero-state">
                      <Icon upright name="wait" />
                      {tHome('next.pending')}
                    </span>
                  ),
                  going: (
                    <span className="hero-state">
                      <Icon upright name="confirmed" />
                      {tHome('next.youGo')}
                    </span>
                  ),
                  absent: (
                    <span className="hero-state">
                      <Icon upright name="cancelled" />
                      {tHome('next.absent')}
                    </span>
                  ),
                }}
              />
            )
          )}
          {m.organiserNote && (
            <p className="hero-line break-words" data-organiser-note>
              {m.organiserNote}
            </p>
          )}
          <AnswerActions
            directions={directions}
            confirmIcon={<Icon name="check" className="size-[1.125rem]" />}
            directionsIcon={<Icon name="directions" className="size-[1.125rem]" />}
          />
        </div>
      </SportHero>
    </AnswerProvider>
  )
}
