import { getLocale, getTranslations } from 'next-intl/server'
import { hasVoted, listEvents, type EventSummary } from '@scm/core'
import { EventRow } from '@/components/events/EventRow'
import { EmptyState } from '@/components/layout/EmptyState'
import { GroundHead, Panel } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { eventStart } from '@/lib/event-start'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

/** The matches played, latest first; the latest waits for the viewer until they have voted. */
export default async function VotingPage() {
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const now = new Date()
  const matches = (await listEvents(db, ctx, { type: 'match', to: now }))
    .filter((m) => eventStart(m) < now)
    .reverse()
  const [latest] = matches
  const [voted, t, locale] = await Promise.all([
    latest ? hasVoted(db, ctx, latest.id) : false,
    getTranslations('Voting'),
    getLocale(),
  ])
  const tl = await getTranslations('Lead.team')
  const open = latest && !voted ? latest : null
  const rest = open ? matches.slice(1) : matches
  const row = (m: EventSummary) => (
    <EventRow
      key={m.id}
      href={`/voting/${m.id}`}
      sport={session.activeClub!.sport}
      type={m.type}
      startsAt={eventStart(m)}
      startTime={m.startTime}
      endTime={m.endTime}
      title={m.title}
      place={m.location}
      locale={locale}
      now={now}
      off={false}
    />
  )

  return (
    <div className="panels">
      <GroundHead
        back={{ href: '/team', label: tl('back') }}
        title={t('title')}
        lead={latest && tl(open ? 'voteOpen' : 'voteDone')}
      />
      {open && (
        <Panel id="open" title={t('latest')} tone="attention">
          <ul className="game-rows">{row(open)}</ul>
          <div className="panel-act">
            <Link href={`/voting/${open.id}`} className="btn btn-primary">
              {t('open')}
            </Link>
          </div>
        </Panel>
      )}
      {rest.length > 0 && (
        <Panel id="played" title={t(open ? 'earlier' : 'played')} text={tl('votePlayed')}>
          <ul className="game-rows">{rest.map(row)}</ul>
        </Panel>
      )}
      {latest ? (
        <Panel id="how" title={t('how')} text={t('subtitle')} />
      ) : (
        // No match to vote on yet, so no button.
        <EmptyState state="votes" title={(await getTranslations('States.empty'))('votes')} />
      )}
    </div>
  )
}
