import { getLocale, getTranslations } from 'next-intl/server'
import { listEvents } from '@scm/core'
import { EventsList } from '@/components/events/EventsList'
import { EmptyState } from '@/components/layout/EmptyState'
import { GroundHead } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { eventStart } from '@/lib/event-start'
import { whenPhrase } from '@/lib/when'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function EventsPage() {
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const [events, t] = await Promise.all([listEvents(db, ctx), getTranslations('Events')])
  const [tl, locale, now] = [await getTranslations('Lead.team'), await getLocale(), new Date()]
  const tEmpty = await getTranslations('States.empty')
  const ahead = events.map((e) => ({ ...e, start: eventStart(e) })).filter((e) => e.start >= now)
  const next = ahead.sort((a, b) => a.start.getTime() - b.start.getTime())[0]
  return (
    <div className="panels">
      <GroundHead
        back={{ href: '/team', label: tl('back') }}
        title={t('title')}
        lead={
          next
            ? tl('events', {
                count: ahead.length,
                when: next.startTime
                  ? whenPhrase(next.start, locale, now)
                  : tl('onDay', { date: formatDate(next.start, locale, { weekday: true }) }),
              })
            : events.length > 0 && tl('eventsEmpty')
        }
      >
        {ctx.role === 'admin' && events.length > 0 && (
          <Link href="/events/new" className="btn btn-secondary btn-small">
            {t('form.title')}
          </Link>
        )}
      </GroundHead>
      {events.length === 0 ? (
        <EmptyState state="day" title={tEmpty('day')}>
          {ctx.role === 'admin' && (
            <Link href="/events/new" className="state-btn">
              {t('form.title')}
            </Link>
          )}
        </EmptyState>
      ) : (
        <EventsList
          sport={session.activeClub!.sport}
          now={now.toISOString()}
          events={events.map((e) => ({
            id: e.id,
            title: e.title,
            type: e.type,
            date: eventStart(e).toISOString(),
            startTime: e.startTime,
            endTime: e.endTime,
            location: e.location,
          }))}
        />
      )}
    </div>
  )
}
