import { Clock } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { TeamTradingCard, cardCoverClass } from '@/components/cards/TradingCards'
import { AsideLink, EmptyState, PageHeader, Section } from '@/components/layout/page'
import { ClubLink } from '@/components/shell/ClubLink'
import { isSport } from '@/lib/format'
import { teamCardData } from '@/lib/server/card-view'
import { loadTeams } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Teams')
  return { title: t('title') }
}

/**
 * My teams (ADR 0051): every team the player is on, as squad cards. Opening one makes it the
 * active club for the Teams pages. Without a team: how to join or create one.
 */
export default async function TeamsPage() {
  const session = await requireSession()
  const [t, tShell, tSports, teams] = await Promise.all([
    getTranslations('Teams'),
    getTranslations('Shell'),
    getTranslations('Sports'),
    loadTeams(session),
  ])
  const activeClubId = session.ctx?.clubId ?? null
  const waiting = session.memberships.filter(
    (m) => m.status === 'pending_approval' || m.status === 'leaving',
  )
  const cards = await Promise.all(
    teams.map((team) => teamCardData(team, team.clubId === activeClubId ? t('active') : undefined)),
  )

  return (
    <div className="space-y-10">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Section
        id="teams"
        title={t('listTitle')}
        aside={<AsideLink href="/onboarding">{tShell('actions.joinTeam')}</AsideLink>}
      >
        {teams.length === 0 ? (
          <EmptyState
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={{ href: '/onboarding', label: tShell('actions.joinTeam') }}
          />
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 min-[1600px]:grid-cols-4 min-[1920px]:grid-cols-5">
            {teams.map((team, i) => (
              <li key={team.clubId}>
                <TeamTradingCard
                  data={cards[i]!}
                  label={team.clubName}
                  cover={
                    <ClubLink
                      clubId={team.clubId}
                      activeClubId={activeClubId}
                      href="/dashboard"
                      className={cardCoverClass}
                    >
                      <span className="sr-only">{t('open', { team: team.clubName })}</span>
                    </ClubLink>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </Section>
      {waiting.length > 0 && (
        <Section id="waiting" title={t('waitingTitle')}>
          <ul className="space-y-1">
            {waiting.map((m) => (
              <li
                key={m.clubId}
                className="flex min-h-14 items-center gap-3 bg-surface px-3 py-2 text-sm"
              >
                <Clock className="size-4 shrink-0 text-warning" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{m.clubName}</span>
                  <span className="block text-muted-foreground">
                    {isSport(m.sport) ? tSports(m.sport) : m.sport}
                  </span>
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {m.status === 'leaving' ? t('leaving') : t('pending')}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  )
}
