import { notFound } from 'next/navigation'
import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getEvent, listRsvps } from '@scm/core'
import { RsvpButtons } from '@/components/events/RsvpButtons'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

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
  const t = await getTranslations('Events')
  const locale = await getLocale()

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Link href="/events" className="text-sm text-muted-foreground hover:underline">
        {t('back')}
      </Link>
      <Card>
        <CardHeader>
          <p className="text-xs font-semibold uppercase tracking-wide text-pitch-ink">
            {t(`detailType.${event.type}`)}
          </p>
          <CardTitle className="text-2xl">{event.title}</CardTitle>
        </CardHeader>
        <CardContent className="info-value space-y-2">
          <p className="flex items-center gap-2">
            <Icon upright name="day" className="h-4 w-4 text-muted-foreground" />
            {formatDate(event.startsAt, locale, { weekday: true })}
          </p>
          <p className="flex items-center gap-2">
            <Icon upright name="time" className="h-4 w-4 text-muted-foreground" />
            {event.startTime} – {event.endTime}
          </p>
          <p className="flex items-center gap-2">
            <Icon upright name="place" className="h-4 w-4 text-muted-foreground" />
            {event.location ?? t('locationUnknown')}
          </p>
          {event.matchFee !== null && (
            <p className="flex items-center gap-2">
              <Icon upright name="wallet" className="h-4 w-4 text-muted-foreground" />
              {t('matchFee', { amount: formatVnd(event.matchFee) })}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t('rsvpTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <RsvpButtons eventId={event.id} current={event.myRsvp} open={event.rsvpOpen} />
          {!event.rsvpOpen && <p className="text-sm text-muted-foreground">{t('rsvpClosed')}</p>}
          <p className="info-label text-muted-foreground">{t('rsvpCounts', event.rsvpCounts)}</p>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        {ctx.role === 'admin' && (
          <Button variant="secondary" asChild>
            <Link href={`/attendance/${event.id}`}>{t('links.attendance')}</Link>
          </Button>
        )}
        {isMatch && (
          <>
            <Button variant="secondary" asChild>
              <Link href={`/voting/${event.id}`}>{t('links.voting')}</Link>
            </Button>
            <Button variant="secondary" asChild>
              <Link href={`/match-payments/${event.id}`}>{t('links.matchFee')}</Link>
            </Button>
          </>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t('responses', { count: rsvps.length })}</CardTitle>
        </CardHeader>
        <CardContent>
          {rsvps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noResponses')}</p>
          ) : (
            <ul className="divide-y">
              {rsvps.map((r) => (
                <li key={r.userId} className="flex items-center justify-between py-2 text-sm">
                  <span>{r.name}</span>
                  <span className="text-muted-foreground">{t(`rsvp.${r.status}`)}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
