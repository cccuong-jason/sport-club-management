import 'server-only'
import { getLocale, getTranslations } from 'next-intl/server'
import { getMySchedule, listEvents, type ClubContext } from '@scm/core'
import type { StatusTone } from '@/components/play/Status'
import { formatTime } from '@/lib/format'
import { monthBounds } from '@/lib/month'
import { getDb } from './db'
import type { Session } from './session'

/** One row of a day (`GameRow`), in words. */
export type MonthItem = {
  key: string
  sport: string
  startsAt: Date
  time: string
  /** Against or with whom; an event's own title. */
  title: string
  /** What kind of game or session. */
  kind: string
  /** "Pitch, until 19:00". */
  place: string
  /** Null for a match between clubs, which has no page yet. */
  href: string | null
  cancelled: boolean
  /** How the viewer's own match or game stands; an event is answered on its page. */
  status: { tone: StatusTone; label: string } | null
}

/**
 * What the calendar shows in a month: the active club's events, and the viewer's own matches and
 * games (ADR 0057), past ones too.
 */
export async function loadMonth(
  session: Session,
  ctx: ClubContext,
  month: string,
): Promise<MonthItem[]> {
  const db = await getDb()
  const now = new Date()
  const [from, to] = monthBounds(month)
  const [t, tRow, locale, events, own] = await Promise.all([
    getTranslations('Games.schedule.state'),
    getTranslations('Games.schedule.row'),
    getLocale(),
    listEvents(db, ctx, { from, to: new Date(to.getTime() - 1) }),
    // A month is never longer than the 31 days it answers at a time.
    getMySchedule(
      db,
      { userId: session.userId },
      { from: from.toISOString(), to: to.toISOString() },
      now,
    ),
  ])
  const club = session.memberships.find((m) => m.clubId === ctx.clubId)
  const until = (place: string | null | undefined, time: string | null) => {
    const at = place?.trim() || tRow('noVenue')
    return time ? tRow('until', { place: at, time }) : at
  }
  return [
    ...events.map((e): MonthItem => ({
      key: `event:${e.id}`,
      sport: club?.sport ?? 'other',
      startsAt: e.startsAt,
      time: e.startTime?.slice(0, 5) ?? '',
      title: e.title,
      kind: tRow(`event.${e.type}`, { club: club?.clubName ?? '' }),
      place: until(e.location, e.endTime?.slice(0, 5) ?? null),
      href: `/events/${e.id}`,
      cancelled: false,
      status: null,
    })),
    ...own.items.map((i): MonthItem => {
      const startsAt = new Date(i.startsAt)
      const cancelled = i.status === 'cancelled'
      const over = new Date(i.endsAt) < now
      return {
        key: `${i.kind}:${i.id}`,
        sport: i.sport,
        startsAt,
        time: formatTime(startsAt, locale),
        title:
          i.kind === 'match'
            ? tRow('versus', { club: i.clubName, opponent: i.opponentName })
            : tRow('gameOf', { host: i.organiserName }),
        kind: i.kind === 'match' ? tRow('match') : tRow(`kinds.${i.format}`),
        place: until(i.venue.name, cancelled ? null : formatTime(new Date(i.endsAt), locale)),
        href: i.kind === 'game' ? `/games/${i.id}` : null,
        cancelled,
        status: cancelled
          ? { tone: 'off', label: t('cancelled') }
          : over
            ? null
            : i.status === 'pending'
              ? { tone: 'wait', label: t('pending') }
              : {
                  tone: 'ok',
                  label: t(
                    i.kind === 'match' ? 'settled' : i.role === 'organiser' ? 'own' : 'place',
                  ),
                },
      }
    }),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.time < b.time ? -1 : 1))
}
