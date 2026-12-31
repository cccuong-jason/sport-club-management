import { getTranslations } from 'next-intl/server'
import { listClubMatches, listEvents, listSeasons } from '@scm/core'
import { NewEventForm, type BusyDay } from '@/components/events/NewEventForm'
import { Stage } from '@/components/layout/parts'
import { formatTime } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireAdmin } from '@/lib/server/session'
import { vnDayKey } from '@/lib/week'

export async function generateMetadata() {
  const t = await getTranslations('Events.form')
  return { title: t('title') }
}

/** A new training session or match of the club, for its admins. */
export default async function NewEventPage() {
  const { session, ctx } = await requireAdmin()
  const db = await getDb()
  const now = new Date()
  const club = session.activeClub!
  const [events, matches, seasons, t, tNext] = await Promise.all([
    listEvents(db, ctx),
    listClubMatches(db, ctx, 'active', now),
    listSeasons(db, ctx),
    getTranslations('Events'),
    getTranslations('Team.next'),
  ])
  // What the team has on already, so that no day is taken twice by mistake.
  const busy: BusyDay[] = [
    ...events.map((e) => ({
      day: vnDayKey(e.startsAt),
      what: [e.startTime, e.title].filter(Boolean).join(' '),
    })),
    ...matches
      .filter((m) => m.status === 'confirmed' || m.status === 'pending_deposit')
      .map((m) => {
        const opponent = m.viewerSide === 'host' ? m.guestClubName : m.hostClubName
        const who = opponent ? tNext('against', { opponent }) : tNext('noOpponent')
        return { day: vnDayKey(m.startsAt), what: `${formatTime(m.startsAt, 'vi')} ${who}` }
      }),
  ].sort((a, b) => a.what.localeCompare(b.what))

  return (
    <>
      <Stage
        low
        sport={club.sport}
        back={{ href: '/events', label: t('title') }}
        line={club.clubName}
        titleId="new-event"
      />
      <NewEventForm
        sport={club.sport}
        today={vnDayKey(now)}
        busy={busy}
        seasons={seasons.map((s) => ({ id: s.id, name: s.name }))}
      />
    </>
  )
}
