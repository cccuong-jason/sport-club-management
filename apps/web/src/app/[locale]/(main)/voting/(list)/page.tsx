import { getLocale, getTranslations } from 'next-intl/server'
import { hasVoted, listEvents, type EventSummary } from '@scm/core'
import { EventRow } from '@/components/events/EventRow'
import { Panel } from '@/components/layout/parts'
import { Link } from '@/i18n/routing'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

/** The matches played, latest first; the latest waits for the viewer until they have voted. */
export default async function VotingPage() {
  const { ctx } = await requireClub()
  const db = await getDb()
  const matches = (await listEvents(db, ctx, { type: 'match', to: new Date() })).reverse()
  const [latest] = matches
  const [voted, t, locale] = await Promise.all([
    latest ? hasVoted(db, ctx, latest.id) : false,
    getTranslations('Voting'),
    getLocale(),
  ])
  const open = latest && !voted ? latest : null
  const rest = open ? matches.slice(1) : matches
  const row = (m: EventSummary) => (
    <EventRow
      href={`/voting/${m.id}`}
      startsAt={m.startsAt}
      time={m.startTime}
      title={m.title}
      place={m.location}
      locale={locale}
    />
  )

  return (
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
      </div>
      {open && (
        <Panel id="open" title={t('latest')} tone="attention">
          <div className="agenda">{row(open)}</div>
          <div className="panel-act">
            <Link href={`/voting/${open.id}`} className="btn btn-primary">
              {t('open')}
            </Link>
          </div>
        </Panel>
      )}
      {rest.length > 0 && (
        <Panel id="played" title={t(open ? 'earlier' : 'played')}>
          <ul className="agenda">
            {rest.map((m) => (
              <li key={m.id}>{row(m)}</li>
            ))}
          </ul>
        </Panel>
      )}
      {matches.length === 0 && (
        <Panel>
          <p className="panel-note mt-0">{t('noMatches')}</p>
        </Panel>
      )}
      <Panel id="how" title={t('how')}>
        <p className="panel-note mt-1">{t('subtitle')}</p>
      </Panel>
    </div>
  )
}
