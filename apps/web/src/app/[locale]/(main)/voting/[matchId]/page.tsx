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
import { AnnounceButton } from '@/components/voting/AnnounceButton'
import { VotingForm } from '@/components/voting/VotingForm'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'

export default async function MatchVotingPage(props: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await props.params
  const { ctx } = await requireClub()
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

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Link href="/voting" className="text-sm text-muted-foreground hover:underline">
        {t('back')}
      </Link>
      <div>
        <h1 className="text-2xl font-bold leading-tight tracking-tight">{event.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {formatDate(event.startsAt, locale, { weekday: true })}
        </p>
      </div>

      {!voted && (
        <VotingForm
          matchId={matchId}
          members={members
            .filter((m) => m.userId !== ctx.userId)
            .map((m) => ({ userId: m.userId, name: m.name }))}
        />
      )}

      {results && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle className="text-lg">{t('results', { count: results.ballots })}</CardTitle>
            {isAdmin && results.ranking.length > 0 && <AnnounceButton matchId={matchId} />}
          </CardHeader>
          <CardContent>
            {results.ranking.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noVotes')}</p>
            ) : (
              <ol className="divide-y">
                {results.ranking.map((r, i) => (
                  <li key={r.playerId} className="flex items-center gap-3 py-2">
                    <span className="w-6 text-center font-heading text-xl">{i + 1}</span>
                    <span className="flex-1 font-medium">{r.name}</span>
                    <span className="text-sm tabular-nums text-muted-foreground">
                      {t('points', { total: r.total })} · {r.firsts}/{r.seconds}/{r.thirds}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-3 text-xs text-muted-foreground">{t('scoringRule')}</p>
          </CardContent>
        </Card>
      )}

      {isAdmin && ballots.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('ballotsTitle')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {ballots.map((b) => (
                <li key={b.voterId} className="py-2">
                  <p className="font-medium">{b.voterName}</p>
                  {b.ballot ? (
                    <p className="text-muted-foreground">
                      1. {nameOf.get(b.ballot.first) ?? '?'} · 2.{' '}
                      {nameOf.get(b.ballot.second) ?? '?'} · 3. {nameOf.get(b.ballot.third) ?? '?'}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">{t('ballotUnreadable')}</p>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
