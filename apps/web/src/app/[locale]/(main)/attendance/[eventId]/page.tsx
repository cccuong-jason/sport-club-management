import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getAttendanceSheet, getEvent } from '@scm/core'
import { AttendanceSheet } from '@/components/attendance/AttendanceSheet'
import { Panel, Stage } from '@/components/layout/parts'
import { formatDate } from '@/lib/format'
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
  const [rows, t, locale] = await Promise.all([
    getAttendanceSheet(db, ctx, eventId),
    getTranslations('Attendance'),
    getLocale(),
  ])
  return (
    <>
      <Stage
        sport={session.activeClub!.sport}
        back={{ href: `/events/${event.id}`, label: event.title }}
        line={`${event.title}, ${formatDate(event.startsAt, locale, { weekday: true })}`}
        title={t('title')}
      />
      {rows.length === 0 ? (
        <div className="panels">
          <Panel>
            <p className="panel-note mt-0">{t('noMembers')}</p>
          </Panel>
        </div>
      ) : (
        <AttendanceSheet
          eventId={event.id}
          rows={rows.map((r) => ({ userId: r.userId, name: r.name, status: r.status }))}
        />
      )}
    </>
  )
}
