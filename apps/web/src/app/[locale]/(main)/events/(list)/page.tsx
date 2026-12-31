import { getTranslations } from 'next-intl/server'
import { listEvents, listSeasons } from '@scm/core'
import { CreateEventForm } from '@/components/events/CreateEventForm'
import { EventsList } from '@/components/events/EventsList'
import { SheetButton } from '@/components/layout/Sheet'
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
  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
        {ctx.role === 'admin' && (
          <SheetButton label={t('form.title')} title={t('form.title')}>
            <CreateEventForm seasons={seasons.map((s) => ({ id: s.id, name: s.name }))} />
          </SheetButton>
        )}
      </div>
      <EventsList
        now={new Date().toISOString()}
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
