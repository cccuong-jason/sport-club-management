import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getEvent, listRsvps } from '@scm/core'
import { RsvpButtons } from '@/components/events/RsvpButtons'
import { DateBlock, Dock, Panel, Stage, StatRow } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { formatDate, formatVnd } from '@/lib/format'
import { eventStart } from '@/lib/event-start'
import { whenPhrase } from '@/lib/when'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

/**
 * One event. Its main action follows the day: before it the viewer's answer, in its own panel; after
 * it the roll call for an admin and the vote for a player of a match, in the dock.
 */
export default async function EventDetail(props: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await props.params
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const event = await getEvent(db, ctx, eventId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  const [rsvps, t, tFee, locale] = await Promise.all([
    listRsvps(db, ctx, eventId),
    getTranslations('Events'),
    getTranslations('MatchPayments'),
    getLocale(),
  ])
  const tl = await getTranslations('Lead')
  const now = new Date()
  const isAdmin = ctx.role === 'admin'
  const isMatch = event.type === 'match'
  const start = eventStart(event)
  const over = start < now
  const canAnswer = event.rsvpOpen && !over

  const links = [
    isAdmin && { id: 'attendance', href: `/attendance/${event.id}`, label: t('links.attendance') },
    isMatch && { id: 'voting', href: `/voting/${event.id}`, label: t('links.voting') },
    isMatch && { id: 'fee', href: `/match-payments/${event.id}`, label: t('links.matchFee') },
  ].filter((l) => l !== false)
  const main = over ? (links.find((l) => l.id !== 'fee') ?? null) : null
  const others = links.filter((l) => l !== main)

  const words = {
    type: event.type,
    when: event.startTime
      ? whenPhrase(start, locale, now)
      : tl('team.onDay', { date: formatDate(start, locale, { weekday: true }) }),
    place: event.location ?? '',
  }
  const lead = event.location
    ? tl(over ? 'team.eventOver' : 'team.event', words)
    : tl(over ? 'team.eventOverNoPlace' : 'team.eventNoPlace', words)

  const panels = (
    <div className="panels">
      <Panel page id="event-title" title={event.title} text={lead}>
        {event.matchFee !== null && (
          <dl className="facts">
            <div>
              <dt>{t('links.matchFee')}</dt>
              <dd>{tFee('perPerson', { fee: formatVnd(event.matchFee) })}</dd>
            </div>
          </dl>
        )}
        {others.length > 0 && (
          <div className="panel-act">
            {others.map((l) => (
              <Link key={l.id} href={l.href} className="btn btn-secondary btn-small">
                {l.label}
              </Link>
            ))}
          </div>
        )}
      </Panel>
      {(canAnswer || !over) && (
        <Panel
          id="rsvp"
          title={t('rsvpTitle')}
          text={
            !canAnswer
              ? t('rsvpClosed')
              : event.myRsvp
                ? tl('team.answered', { answer: event.myRsvp })
                : tl('schedule.waiting')
          }
          tone={canAnswer && !event.myRsvp ? 'attention' : undefined}
        >
          {canAnswer && <RsvpButtons eventId={event.id} current={event.myRsvp} />}
        </Panel>
      )}
      <Panel
        id="responses"
        title={t('responses')}
        text={rsvps.length === 0 ? t('noResponses') : !over && tl('team.responses')}
      >
        {rsvps.length > 0 && (
          <>
            <div className="mt-3">
              <StatRow
                label={t('responses')}
                stats={(['yes', 'maybe', 'no'] as const).map((s) => ({
                  label: t(`rsvp.${s}`),
                  value: event.rsvpCounts[s],
                }))}
              />
            </div>
            <ul className="tasks">
              {rsvps.map((r) => (
                <li key={r.userId}>
                  <span className="min-w-0 flex-1 font-medium">{r.name}</span>
                  <span className="info-label text-muted-foreground">{t(`rsvp.${r.status}`)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  )

  return (
    <>
      <Stage
        sport={session.activeClub!.sport}
        off={over}
        back={{ href: '/events', label: t('title') }}
        kick={event.startTime ?? undefined}
        line={[
          formatDate(event.startsAt, locale, { weekday: true }),
          event.endTime && t('until', { time: event.endTime }),
        ]
          .filter(Boolean)
          .join(', ')}
        titleId="event-title"
        day={
          <DateBlock
            large
            date={event.startsAt}
            locale={locale}
            now={now}
            state={over ? 'past' : event.myRsvp === 'yes' ? 'accepted' : undefined}
          />
        }
      />
      {main ? (
        <div className="with-dock">
          {panels}
          <Dock label={main.label}>
            <Link href={main.href} className="btn btn-primary">
              {main.label}
            </Link>
          </Dock>
        </div>
      ) : (
        panels
      )}
    </>
  )
}
