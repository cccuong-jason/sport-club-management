import type { VenueStatus } from '@scm/contract'
import { Navigation } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { SportHero } from '@/components/sport-art/SportArt'
import { formatDayMonth, formatTime } from '@/lib/format'
import { dayWord } from '@/lib/kickoff'
import { directionsUrl, vnWeekday, weekdayKey } from '@/lib/week'
import {
  AnswerActions,
  AnswerProvider,
  GoingCount,
  PendingLine,
  type Attendance,
} from './AnswerPanel'
import { Distance } from './Distance'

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
  | { kind: 'match'; ownTeam: string; opponent: string }
  | { kind: 'game'; title: string; hostName: string; taken: number; capacity: number }
)

/**
 * Home's opener (ADR 0059): the viewer's next agreed match on its own sport's picture. The giant
 * kick-off time may lie partly behind the ball, so the sentence under it says the time again. A
 * part without data stays out: directions need the pitch's coordinates.
 */
export async function NextMatchHero({
  m,
  now,
  heading: Heading = 'h1',
}: {
  m: NextMatch
  now: Date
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
  const where = m.venue.location ? (
    <>
      {venue}
      <Distance lat={m.venue.location.lat} lng={m.venue.location.lng} separator=", " />
    </>
  ) : (
    venue
  )
  const directions = m.venue.location && directionsUrl(m.venue.location)

  return (
    <AnswerProvider attendance={m.attendance}>
      <SportHero sport={m.sport} kick={time} roll aria-label={tHome('nextMatch')}>
        <div data-focal>
          <Heading className="hero-title">
            {m.kind === 'match'
              ? t('against', { day, opponent: m.opponent })
              : t('game', { day, title: m.title })}
          </Heading>
          <p className="hero-line">
            {t.rich('timeAt', { time, venue: () => where })}{' '}
            {m.kind === 'match' ? (
              m.attendance && (
                <>
                  {t.rich('going', { team: m.ownTeam, count: () => <GoingCount side="own" /> })}{' '}
                  {t.rich('going', {
                    team: m.opponent,
                    count: () => <GoingCount side="opponent" />,
                  })}
                </>
              )
            ) : (
              <>
                {t('taken', { taken: m.taken, capacity: m.capacity, host: m.hostName })}{' '}
                <span data-status>{t('status', { status: m.statusLabel })}</span>
              </>
            )}
          </p>
          <PendingLine note={m.organiserNote} />
          <AnswerActions
            directions={directions}
            directionsIcon={<Navigation aria-hidden className="size-[1.125rem]" />}
          />
        </div>
      </SportHero>
    </AnswerProvider>
  )
}
