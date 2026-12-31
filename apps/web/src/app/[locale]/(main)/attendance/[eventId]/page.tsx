import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getAttendanceSheet, getEvent } from '@scm/core'
import { AttendanceSheet } from '@/components/attendance/AttendanceSheet'
import { DateBlock, Panel, Stage } from '@/components/layout/parts'
import { formatDate } from '@/lib/format'
import { eventStart } from '@/lib/event-start'
import { getDb } from '@/lib/server/db'
import { requireAdmin } from '@/lib/server/session'

export default async function AttendancePage(props: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await props.params
  const { session, ctx } = await requireAdmin()
  const db = await getDb()
  const event = await getEvent(db, ctx, eventId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  const now = new Date()
  const [rows, t, locale] = await Promise.all([
    getAttendanceSheet(db, ctx, eventId),
    getTranslations('Attendance'),
    getLocale(),
  ])
  const tl = await getTranslations('Lead.team')
  return (
    <>
      <Stage
        sport={session.activeClub!.sport}
        back={{ href: `/events/${event.id}`, label: event.title }}
        line={formatDate(event.startsAt, locale, { weekday: true })}
        titleId="roll-title"
        day={
          <DateBlock
            large
            date={event.startsAt}
            locale={locale}
            now={now}
            state={eventStart(event) < now ? 'past' : undefined}
          />
        }
      />
      {rows.length === 0 ? (
        <div className="panels">
          <Panel page id="roll-title" title={t('title')} text={t('noMembers')} />
        </div>
      ) : (
        <AttendanceSheet
          eventId={event.id}
          lead={tl('rollCall', { title: event.title })}
          rows={rows.map((r) => ({ userId: r.userId, name: r.name, status: r.status }))}
        />
      )}
    </>
  )
}
