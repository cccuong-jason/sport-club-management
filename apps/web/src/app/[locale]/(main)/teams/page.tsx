import { Icon } from '@/components/icons/Icon'
import { getTranslations } from 'next-intl/server'
import { AsideLink, EmptyState, PageHeader, Section } from '@/components/layout/page'
import { ClubLink } from '@/components/shell/ClubLink'
import { TeamPanel, panelCoverClass } from '@/components/sport-art/TeamPanel'
import { isSport } from '@/lib/format'
import { loadTeams } from '@/lib/server/player'
import { Art } from '@/components/art/Art'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Teams')
  return { title: t('title') }
}

/**
 * My teams (ADR 0051): every team the player is on, each on its sport's court. Opening one makes
 * it the active club for the Teams pages. Without a team: how to join or create one.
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
  const sportName = (id: string) => (isSport(id) ? tSports(id) : id)

  return (
    <div className="space-y-10">
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        aside={
          teams.length > 0 && <AsideLink href="/onboarding">{tShell('actions.joinTeam')}</AsideLink>
        }
      />
      <section aria-label={t('listTitle')}>
        {teams.length === 0 ? (
          <EmptyState
            picture={<Art scene="teamIdle" />}
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={{ href: '/onboarding', label: tShell('actions.joinTeam') }}
          />
        ) : (
          <ul className="grid gap-[1.125rem] sm:grid-cols-2 lg:grid-cols-3">
            {teams.map((team) => (
              <li key={team.clubId}>
                <TeamPanel
                  sport={team.sport}
                  sportLabel={sportName(team.sport)}
                  note={team.clubId === activeClubId && <span>{t('active')}</span>}
                  name={team.clubName}
                  label={team.clubName}
                  cover={
                    <ClubLink
                      clubId={team.clubId}
                      activeClubId={activeClubId}
                      href="/dashboard"
                      className={panelCoverClass}
                    >
                      <span className="sr-only">{t('open', { team: team.clubName })}</span>
                    </ClubLink>
                  }
                >
                  <p className="info-label mt-1 text-base">{tShell(`roles.${team.role}`)}</p>
                  <p className="info-value mt-auto pt-4">
                    {t('members', { count: team.activeMembers })}
                    {team.matches !== null && team.matches > 0 && (
                      <>, {t('matches', { count: team.matches })}</>
                    )}
                  </p>
                </TeamPanel>
              </li>
            ))}
          </ul>
        )}
      </section>
      {waiting.length > 0 && (
        <Section id="waiting" title={t('waitingTitle')}>
          <ul className="people">
            {waiting.map((m) => (
              <li key={m.clubId} className="person">
                <Icon upright name="time" className="size-5 shrink-0 text-warning" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{m.clubName}</span>
                  <span className="info-label block text-muted-foreground">
                    {sportName(m.sport)}
                  </span>
                </span>
                <span className="info-label shrink-0 text-muted-foreground">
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
