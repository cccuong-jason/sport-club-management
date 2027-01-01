import { notFound } from 'next/navigation'
import {
  DomainError,
  ballotsForMatch,
  getEvent,
  hasVoted,
  listMembers,
  matchResults,
} from '@scm/core'
import { getLocale, getTranslations } from 'next-intl/server'
import { EmptyState } from '@/components/layout/EmptyState'
import { Dock, Panel, Stage } from '@/components/layout/parts'
import { AnnounceButton } from '@/components/voting/AnnounceButton'
import { VotingForm } from '@/components/voting/VotingForm'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function MatchVotingPage(props: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await props.params
  const { session, ctx } = await requireClub()
  const db = await getDb()
  const event = await getEvent(db, ctx, matchId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  if (event.type !== 'match') notFound()
  const isAdmin = ctx.role === 'admin'
  const t = await getTranslations('Voting')
  const locale = await getLocale()
  const voted = await hasVoted(db, ctx, matchId)
  const showResults = voted || isAdmin
  const [members, results, ballots] = await Promise.all([
    voted ? Promise.resolve([]) : listMembers(db, ctx, { statuses: ['active'] }),
    showResults ? matchResults(db, ctx, matchId) : Promise.resolve(null),
    isAdmin ? ballotsForMatch(db, ctx, matchId) : Promise.resolve([]),
  ])
  const nameOf = new Map(members.map((m) => [m.userId, m.name]))
  for (const r of results?.ranking ?? []) nameOf.set(r.playerId, r.name)

  const tl = await getTranslations('Lead.team')
  const tEmpty = await getTranslations('States.empty')
  const canAnnounce = isAdmin && !!results && results.ranking.length > 0
  const after = (
    <>
      {results && results.ranking.length === 0 && (
        // Only an admin sees this, before the first ballot: their own is the way on.
        <EmptyState size="small" state="votes" title={tEmpty('votes')}>
          {!voted && (
            <a href="#vote-first" className="state-btn">
              {tEmpty('vote')}
            </a>
          )}
        </EmptyState>
      )}
      {results && results.ranking.length > 0 && (
        <Panel
          id="results"
          title={t('results', { count: results.ballots })}
          text={t('scoringRule')}
        >
          <ol className="tasks">
            {results.ranking.map((r, i) => (
              <li key={r.playerId}>
                <span className="numerals w-6 text-xl">{i + 1}</span>
                <span className="task-words">
                  <b>{r.name}</b>
                  <span>
                    {t('places', { first: r.firsts, second: r.seconds, third: r.thirds })}
                  </span>
                </span>
                <span className="task-end">{t('points', { total: r.total })}</span>
              </li>
            ))}
          </ol>
          {canAnnounce && !voted && (
            <div className="panel-act">
              <AnnounceButton matchId={matchId} main={false} />
            </div>
          )}
        </Panel>
      )}
      {isAdmin && ballots.length > 0 && (
        <Panel id="ballots" title={t('ballotsTitle')} text={tl('ballots')}>
          <ul className="tasks">
            {ballots.map((b) => (
              <li key={b.voterId}>
                <span className="task-words">
                  <b>{b.voterName}</b>
                  <span>
                    {b.ballot
                      ? [b.ballot.first, b.ballot.second, b.ballot.third]
                          .map((id, i) => `${i + 1}. ${nameOf.get(id) ?? '?'}`)
                          .join(', ')
                      : t('ballotUnreadable')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  )

  const head = (
    <Panel page id="match-name" title={event.title} text={tl(voted ? 'voted' : 'vote')} />
  )

  return (
    <>
      <Stage
        low
        sport={session.activeClub!.sport}
        back={{ href: '/voting', label: t('title') }}
        line={formatDate(event.startsAt, locale, { weekday: true })}
        titleId="match-name"
      />
      {!voted ? (
        <VotingForm
          matchId={matchId}
          head={head}
          members={members
            .filter((m) => m.userId !== ctx.userId)
            .map((m) => ({ userId: m.userId, name: m.name }))}
        >
          {after}
        </VotingForm>
      ) : canAnnounce ? (
        <div className="with-dock">
          <div className="panels">
            {head}
            {after}
          </div>
          <Dock label={t('announce')}>
            <AnnounceButton matchId={matchId} main />
          </Dock>
        </div>
      ) : (
        <div className="panels">
          {head}
          {after}
        </div>
      )}
    </>
  )
}
