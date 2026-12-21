import { CircleDollarSign, MailQuestion } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { PlayerTradingCard, TeamTradingCard, cardCoverClass } from '@/components/cards/TradingCards'
import { AgendaList } from '@/components/games/GameLists'
import { AsideLink, EmptyState, PageHeader, Section } from '@/components/layout/page'
import { fromOpenMatch } from '@/components/match/data'
import { MatchGrid } from '@/components/match/MatchCard'
import { ClubLink } from '@/components/shell/ClubLink'
import { formatDate, formatVnd } from '@/lib/format'
import { playerCardData, teamCardData } from '@/lib/server/card-view'
import { loadAgenda, loadDues, loadOpenGames, loadOwnCard, loadTeams } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Shell.sections')
  return { title: t('home') }
}

/** The player's home (ADR 0051): next games, open games, card, to-dos, teams. */
export default async function HomePage() {
  const session = await requireSession()
  const [t, tShell, locale] = await Promise.all([
    getTranslations('Home'),
    getTranslations('Shell'),
    getLocale(),
  ])
  const now = new Date()
  const [agenda, dues, teams, card, open] = await Promise.all([
    loadAgenda(session),
    loadDues(session),
    loadTeams(session),
    loadOwnCard(session),
    loadOpenGames(session, { limit: 4 }),
  ])
  const activeClubId = session.ctx?.clubId ?? null
  const replies = agenda.filter((i) => i.kind === 'event' && i.rsvpOpen && i.myRsvp === null)
  const [cardData, teamCards] = await Promise.all([
    card ? playerCardData(card) : null,
    Promise.all(
      teams.map((team) =>
        teamCardData(team, team.clubId === activeClubId ? t('activeTeam') : undefined),
      ),
    ),
  ])
  const todoCount = dues.length + replies.length
  const todoRow =
    'flex w-full items-center gap-3 py-2.5 text-left text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

  return (
    <div className="space-y-6">
      <PageHeader title={t('title', { name: session.name })} subtitle={t('subtitle')} />

      <div className="grid grid-cols-1 gap-x-8 gap-y-8 lg:grid-cols-12">
        <div className="space-y-8 lg:col-span-8 lg:row-span-3 min-[1600px]:col-span-6 min-[1600px]:row-span-1">
          <Section
            id="next-up"
            title={t('nextUp')}
            aside={t('nextUpAside', { count: agenda.length })}
          >
            {agenda.length === 0 ? (
              <EmptyState
                title={t('nextUpEmpty')}
                body={teams.length === 0 ? t('nextUpEmptyNoTeam') : undefined}
                action={{ href: '/games', label: tShell('actions.findGame') }}
              />
            ) : (
              <AgendaList items={agenda.slice(0, 6)} activeClubId={activeClubId} now={now} />
            )}
          </Section>

          <Section
            id="open-games"
            title={t('openGames')}
            aside={
              open.items.length > 0 ? <AsideLink href="/games">{t('seeAll')}</AsideLink> : null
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
              <MatchGrid
                cards={open.items.map((i) =>
                  fromOpenMatch(
                    i,
                    i.post.venue.venueId ? (open.venues[i.post.venue.venueId] ?? null) : null,
                  ),
                )}
                now={now}
                className="md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2"
              />
            )}
          </Section>
        </div>

        <div className="space-y-8 lg:col-span-4 min-[1600px]:col-span-3">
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

          <Section id="todo" title={t('todo')} aside={t('todoAside', { count: todoCount })}>
            {todoCount === 0 ? (
              <p className="text-sm text-muted-foreground">{t('todoEmpty')}</p>
            ) : (
              <ul className="divide-y border-y">
                {dues.map((d) => (
                  <li key={d.key}>
                    <ClubLink
                      clubId={d.clubId}
                      activeClubId={activeClubId}
                      href="/funds"
                      className={todoRow}
                    >
                      <CircleDollarSign className="size-4 shrink-0 text-warning" aria-hidden />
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
                      <span className="shrink-0 font-semibold tabular-nums">
                        {formatVnd(d.amount)}
                      </span>
                    </ClubLink>
                  </li>
                ))}
                {replies.map((r) => (
                  <li key={r.key}>
                    <ClubLink
                      clubId={r.clubId}
                      activeClubId={activeClubId}
                      href={r.href}
                      className={todoRow}
                    >
                      <MailQuestion className="size-4 shrink-0 text-muted-foreground" aria-hidden />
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
        </div>

        <div className="lg:col-span-4 min-[1600px]:col-span-3">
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
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
                {teams.map((team, i) => (
                  <li key={team.clubId}>
                    <TeamTradingCard
                      data={teamCards[i]!}
                      label={team.clubName}
                      cover={
                        <ClubLink
                          clubId={team.clubId}
                          activeClubId={activeClubId}
                          href="/dashboard"
                          className={cardCoverClass}
                        >
                          <span className="sr-only">{t('openTeam', { team: team.clubName })}</span>
                        </ClubLink>
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  )
}
