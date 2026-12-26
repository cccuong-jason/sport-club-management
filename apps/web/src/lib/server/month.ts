import 'server-only'
import { getLocale, getTranslations } from 'next-intl/server'
import { getMySchedule, listEvents, type ClubContext, type EventType } from '@scm/core'
import { formatTime } from '@/lib/format'
import { getDb } from './db'
import type { Session } from './session'

export type MonthItem = {
  key: string
  sport: string
  startsAt: Date
  time: string | null
  title: string
  /** Null for a match between clubs, which has no page yet. */
  href: string | null
  cancelled: boolean
} & ({ kind: 'event'; eventType: EventType } | { kind: 'match' | 'game' })

/** `getMySchedule` answers at most 31 days at a time. */
const SCHEDULE_MS = 31 * 86_400_000

/**
 * What the calendar shows between two instants: the active club's events, and the viewer's own
 * matches and games (ADR 0057), past ones too.
 */
export async function loadMonth(
  session: Session,
  ctx: ClubContext,
  from: Date,
  to: Date,
): Promise<MonthItem[]> {
  const db = await getDb()
  const now = new Date()
  const ranges: [Date, Date][] = []
  for (let at = from; at < to;) {
    const end = new Date(Math.min(at.getTime() + SCHEDULE_MS, to.getTime()))
    ranges.push([at, end])
    at = end
  }
  const [t, tMatch, locale, events, own] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Match'),
    getLocale(),
    listEvents(db, ctx, { from, to: new Date(to.getTime() - 1) }),
    Promise.all(
      ranges.map(([a, b]) =>
        getMySchedule(
          db,
          { userId: session.userId },
          { from: a.toISOString(), to: b.toISOString() },
          now,
        ),
      ),
    ),
  ])
  const clubSport = session.memberships.find((m) => m.clubId === ctx.clubId)?.sport ?? 'other'
  return [
    ...events.map((e): MonthItem => ({
      key: `event:${e.id}`,
      kind: 'event',
      eventType: e.type,
      sport: clubSport,
      startsAt: e.startsAt,
      time: e.startTime,
      title: e.title,
      href: `/events/${e.id}`,
      cancelled: false,
    })),
    ...own
      .flatMap((r) => r.items)
      .map((i): MonthItem => {
        const startsAt = new Date(i.startsAt)
        return {
          key: `${i.kind}:${i.id}`,
          kind: i.kind,
          sport: i.sport,
          startsAt,
          time: formatTime(startsAt, locale),
          title:
            i.kind === 'match'
              ? t('versus', { opponent: i.opponentName })
              : tMatch(`titles.${i.format}`, { host: i.organiserName }),
          href: i.kind === 'game' ? `/games/${i.id}` : null,
          cancelled: i.status === 'cancelled',
        }
      }),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}
