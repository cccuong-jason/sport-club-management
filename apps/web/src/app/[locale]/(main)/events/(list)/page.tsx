import { getLocale, getTranslations } from 'next-intl/server'
import { listEvents, listSeasons } from '@scm/core'
import { CreateEventForm } from '@/components/events/CreateEventForm'
import { EventsList } from '@/components/events/EventsList'
import { GroundHead } from '@/components/layout/parts'
import { SheetButton } from '@/components/layout/Sheet'
import { whenPhrase } from '@/lib/when'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function EventsPage() {
  const { ctx } = await requireClub()
  const db = await getDb()
  const [events, seasons, t] = await Promise.all([
    listEvents(db, ctx),
    listSeasons(db, ctx),
    getTranslations('Events'),
  ])
  const [tl, locale, now] = [await getTranslations('Lead.team'), await getLocale(), new Date()]
  const ahead = events.filter((e) => e.startsAt >= now)
  const next = ahead.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0]
  return (
    <div className="panels">
      <GroundHead
        title={t('title')}
        lead={
          next
            ? tl('events', { count: ahead.length, when: whenPhrase(next.startsAt, locale, now) })
            : tl('eventsEmpty')
        }
      >
        {ctx.role === 'admin' && (
          <SheetButton label={t('form.title')} title={t('form.title')} text={tl('createEvent')}>
            <CreateEventForm seasons={seasons.map((s) => ({ id: s.id, name: s.name }))} />
          </SheetButton>
        )}
      </GroundHead>
      <EventsList
        now={now.toISOString()}
        events={events.map((e) => ({
          id: e.id,
          title: e.title,
          type: e.type,
          date: e.startsAt.toISOString(),
          startTime: e.startTime,
          endTime: e.endTime,
          location: e.location,
        }))}
      />
    </div>
  )
}
