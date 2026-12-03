import { notFound } from 'next/navigation'
import { CalendarDays, Clock, MapPin, Wallet } from 'lucide-react'
import { DomainError, getEvent, listRsvps } from '@scm/core'
import { RsvpButtons } from '@/components/events/RsvpButtons'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

const RSVP_LABEL = { yes: 'Tham gia', maybe: 'Chưa chắc', no: 'Vắng' } as const

export default async function EventDetail(props: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await props.params
  const { ctx } = await requireClub()
  const db = await getDb()
  const event = await getEvent(db, ctx, eventId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  const rsvps = await listRsvps(db, ctx, eventId)
  const isMatch = event.type === 'match'

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Link href="/events" className="text-sm text-muted-foreground hover:underline">
        ← Sự kiện
      </Link>
      <Card>
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-pitch-ink">
            {isMatch ? 'Trận đấu' : 'Buổi tập'}
          </p>
          <CardTitle className="text-2xl">{event.title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden />
            {formatDate(event.startsAt, { weekday: true })}
          </p>
          <p className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-muted-foreground" aria-hidden />
            {event.startTime} – {event.endTime}
          </p>
          <p className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-muted-foreground" aria-hidden />
            {event.location ?? 'Chưa xác định'}
          </p>
          {event.matchFee !== null && (
            <p className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-muted-foreground" aria-hidden />
              Phí trận: {formatVnd(event.matchFee)} / người
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Bạn có tham gia?</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <RsvpButtons eventId={event.id} current={event.myRsvp} open={event.rsvpOpen} />
          {!event.rsvpOpen && (
            <p className="text-sm text-muted-foreground">Sự kiện đã đóng đăng ký.</p>
          )}
          <p className="text-sm text-muted-foreground">
            {event.rsvpCounts.yes} tham gia · {event.rsvpCounts.maybe} chưa chắc ·{' '}
            {event.rsvpCounts.no} vắng
          </p>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        {ctx.role === 'admin' && (
          <Button variant="outline" asChild>
            <Link href={`/attendance/${event.id}`}>Điểm danh</Link>
          </Button>
        )}
        {isMatch && (
          <>
            <Button variant="outline" asChild>
              <Link href={`/voting/${event.id}`}>Bình chọn MVP</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href={`/match-payments/${event.id}`}>Phí trận</Link>
            </Button>
          </>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Phản hồi ({rsvps.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {rsvps.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có ai phản hồi.</p>
          ) : (
            <ul className="divide-y">
              {rsvps.map((r) => (
                <li key={r.userId} className="flex items-center justify-between py-2 text-sm">
                  <span>{r.name}</span>
                  <span className="text-muted-foreground">{RSVP_LABEL[r.status]}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
