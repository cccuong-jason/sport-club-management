import { getTranslations } from 'next-intl/server'
import { listEvents, listSeasons } from '@scm/core'
import { CreateEventForm } from '@/components/events/CreateEventForm'
import { EventsList } from '@/components/events/EventsList'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function EventsPage() {
  const { ctx } = await requireClub()
  const db = await getDb()
  const [events, seasons] = await Promise.all([listEvents(db, ctx), listSeasons(db, ctx)])
  const isAdmin = ctx.role === 'admin'
  const t = await getTranslations('Events')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {isAdmin && <CreateEventForm seasons={seasons.map((s) => ({ id: s.id, name: s.name }))} />}
      <EventsList
        isAdmin={isAdmin}
        events={[...events].reverse().map((e) => ({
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
