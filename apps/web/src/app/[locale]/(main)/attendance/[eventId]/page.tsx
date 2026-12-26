import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getAttendanceSheet, getEvent } from '@scm/core'
import { AttendanceSheet } from '@/components/attendance/AttendanceSheet'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireAdmin } from '@/lib/server/session'

export default async function AttendancePage(props: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await props.params
  const { ctx } = await requireAdmin()
  const db = await getDb()
  const event = await getEvent(db, ctx, eventId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  const rows = await getAttendanceSheet(db, ctx, eventId)
  const t = await getTranslations('Attendance')
  const locale = await getLocale()

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Link href={`/events/${event.id}`} className="text-sm text-muted-foreground hover:underline">
        ← {event.title}
      </Link>
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {event.title} · {formatDate(event.startsAt, locale, { weekday: true })}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t('noMembers')}</p>
      ) : (
        <AttendanceSheet
          eventId={event.id}
          rows={rows.map((r) => ({ userId: r.userId, name: r.name, status: r.status }))}
        />
      )}
    </div>
  )
}
