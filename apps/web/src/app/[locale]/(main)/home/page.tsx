import { CircleDollarSign, MailQuestion } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { PlayerTradingCard } from '@/components/cards/TradingCards'
import { AgendaList, matchStatusKey } from '@/components/games/GameLists'
import { AsideLink, EmptyState, PageHeader, Section } from '@/components/layout/page'
import { CompactVnd } from '@/components/match/CompactVnd'
import { fromOpenMatch } from '@/components/match/data'
import { MatchRail } from '@/components/match/MatchCard'
import { NextMatchCard } from '@/components/match/NextMatchCard'
import { Shield } from '@/components/match/parts'
import { ClubLink } from '@/components/shell/ClubLink'
import { formatDate, isSport } from '@/lib/format'
import { playerCardData } from '@/lib/server/card-view'
import {
  loadAgenda,
  loadDues,
  loadOpenGames,
  loadOwnCard,
  loadTeams,
  loadVenueStatus,
  type AgendaItem,
} from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Shell.sections')
  return { title: t('home') }
}

/** The name to greet: the first word of the display name, as the owner's mock does. */
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/** An agreed match: an opponent, not cancelled, confirmed (or, deposits hidden, accepted). */
const isAgreed = (i: AgendaItem): i is Extract<AgendaItem, { kind: 'match' }> =>
  i.kind === 'match' &&
  i.opponent !== null &&
  i.postState !== 'cancelled' &&
  (i.status === 'confirmed' || i.status === 'pending_deposit')

const tileRow =
  'flex min-h-14 w-full items-center gap-3 rounded-xl p-2 text-left text-sm hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

/**
 * The player's home (ADR 0051), calm (DESIGN.md section 5): one focal point, the next agreed
 * match as the only large night card; the rest of the next 14 days as rows; open games as
 * compact cards; the player card, what needs the player and their teams on neutral tiles.
 */
export default async function HomePage() {
  const session = await requireSession()
  const [t, tShell, tGames, tSports, locale] = await Promise.all([
    getTranslations('Home'),
    getTranslations('Shell'),
    getTranslations('Games'),
    getTranslations('Sports'),
    getLocale(),
  ])
  const now = new Date()
  const [agenda, dues, teams, card, open] = await Promise.all([
    loadAgenda(session),
    loadDues(session),
    loadTeams(session),
    loadOwnCard(session),
    loadOpenGames(session, { limit: 3 }),
  ])
  const activeClubId = session.ctx?.clubId ?? null
  const next = agenda.find(isAgreed) ?? null
  const rest = next ? agenda.filter((i) => i.key !== next.key) : agenda
  const replies = agenda.filter((i) => i.kind === 'event' && i.rsvpOpen && i.myRsvp === null)
  const [cardData, nextVenueStatus] = await Promise.all([
    card ? playerCardData(card) : null,
    next ? loadVenueStatus(next.venueId) : null,
  ])
  const todoCount = dues.length + replies.length
  const sportLabel = (s: string) => (isSport(s) ? tSports(s) : s)

  return (
    <div className="space-y-10">
      <PageHeader title={t('title', { name: firstName(session.name) })} />

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-x-8">
        <div className="min-w-0 space-y-10 lg:col-span-8">
          <Section id="next-match" title={t('nextMatch')}>
            {next ? (
              <NextMatchCard
                now={now}
                m={{
                  ownTeam: next.clubName,
                  opponent: next.opponent,
                  startsAt: next.startsAt,
                  sport: next.matchSport,
                  pitchType: next.pitchType,
                  venue: next.venue,
                  venueAddress: next.venueAddress,
                  venueStatus: nextVenueStatus,
                  statusLabel: tGames(matchStatusKey(next.status)),
                }}
              />
            ) : (
              <EmptyState
                title={t('nextMatchEmpty')}
                body={teams.length === 0 ? t('nextUpEmptyNoTeam') : undefined}
                action={{ href: '/games', label: tShell('actions.findGame') }}
              />
            )}
          </Section>

          {(rest.length > 0 || !next) && (
            <Section id="next-up" title={t('nextUp')}>
              {rest.length === 0 ? (
                <EmptyState title={t('nextUpEmpty')} />
              ) : (
                <AgendaList items={rest.slice(0, 6)} activeClubId={activeClubId} now={now} />
              )}
            </Section>
          )}

          <Section
            id="open-games"
            title={t('openGames')}
            aside={
              open.items.length > 0 ? <AsideLink href="/games">{t('seeOnMap')}</AsideLink> : null
            }
          >
            {open.items.length === 0 ? (
              <EmptyState
                title={t('openGamesEmpty')}
                body={teams.length === 0 ? t('openGamesEmptyNoTeam') : t('openGamesEmptyTeam')}
                action={
                  teams.length === 0
                    ? { href: '/teams', label: tShell('actions.joinTeam') }
                    : undefined
                }
              />
            ) : (
              <MatchRail
                label={t('openGames')}
                now={now}
                cards={open.items.map((i) =>
                  fromOpenMatch(
                    i,
                    i.post.venue.venueId ? (open.venues[i.post.venue.venueId] ?? null) : null,
                  ),
                )}
              />
            )}
          </Section>
        </div>

        <div className="min-w-0 space-y-10 lg:col-span-4">
          <Section
            id="my-card"
            title={t('myCard')}
            aside={card ? <AsideLink href="/profile">{t('openCard')}</AsideLink> : null}
          >
            {cardData ? (
              <PlayerTradingCard data={cardData} label={t('myCard')} size="compact" />
            ) : (
              <EmptyState
                title={t('cardEmpty')}
                body={t('cardEmptyBody')}
                action={{ href: '/profile', label: t('cardCreate') }}
              />
            )}
          </Section>

          <Section id="todo" title={t('todo')}>
            {todoCount === 0 ? (
              <p className="rounded-2xl bg-surface px-4 py-4 text-sm text-muted-foreground">
                {t('todoEmpty')}
              </p>
            ) : (
              <ul className="space-y-1 rounded-2xl bg-surface p-2">
                {dues.map((d) => (
                  <li key={d.key}>
                    <ClubLink
                      clubId={d.clubId}
                      activeClubId={activeClubId}
                      href="/funds"
                      className={tileRow}
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-raised">
                        <CircleDollarSign className="size-5 text-warning" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{d.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {d.dueDate
                            ? t('dueLine', {
                                club: d.clubName,
                                date: formatDate(d.dueDate, locale),
                              })
                            : d.clubName}
                        </span>
                      </span>
                      <CompactVnd
                        amount={d.amount}
                        className="shrink-0 font-heading text-lg tabular-nums"
                      />
                    </ClubLink>
                  </li>
                ))}
                {replies.map((r) => (
                  <li key={r.key}>
                    <ClubLink
                      clubId={r.clubId}
                      activeClubId={activeClubId}
                      href={r.href}
                      className={tileRow}
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-raised">
                        <MailQuestion className="size-5 text-muted-foreground" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">
                          {r.kind === 'event' ? r.title : ''}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {t('replyLine', {
                            club: r.clubName,
                            date: formatDate(r.startsAt, locale, { weekday: true }),
                          })}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-action-ink">
                        {t('reply')}
                      </span>
                    </ClubLink>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            id="my-teams"
            title={t('myTeams')}
            aside={<AsideLink href="/teams">{t('allTeams')}</AsideLink>}
          >
            {teams.length === 0 ? (
              <EmptyState
                title={t('teamsEmpty')}
                body={t('teamsEmptyBody')}
                action={{ href: '/onboarding', label: tShell('actions.joinTeam') }}
              />
            ) : (
              <ul className="space-y-1 rounded-2xl bg-surface p-2">
                {teams.map((team) => {
                  const active = team.clubId === activeClubId
                  return (
                    <li key={team.clubId}>
                      <ClubLink
                        clubId={team.clubId}
                        activeClubId={activeClubId}
                        href="/dashboard"
                        className={tileRow}
                      >
                        <Shield name={team.clubName} className="w-9 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-heading text-base uppercase leading-tight tracking-wide">
                            {team.clubName}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[
                              sportLabel(team.sport),
                              t('members', { count: team.activeMembers }),
                              team.role === 'admin' ? tShell('roles.admin') : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                        {active && (
                          <span className={cn('shrink-0 text-xs font-semibold text-action-ink')}>
                            {t('activeTeam')}
                          </span>
                        )}
                      </ClubLink>
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  )
}
