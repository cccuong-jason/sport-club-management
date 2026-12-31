import { getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'
import { EmptyState } from '@/components/layout/page'
import { Panel } from '@/components/layout/parts'
import { ClubLink } from '@/components/shell/ClubLink'
import { SportBall, SportCourt, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import { isSport } from '@/lib/format'
import { loadTeams } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Teams')
  return { title: t('title') }
}

/**
 * My teams (ADR 0051): every team the player is on, a panel each under its sport's court. Opening one makes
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
    <div className="panels">
      <div className="ground-head">
        <h1>{t('title')}</h1>
        {teams.length > 0 && (
          <Link href="/onboarding" className="btn btn-secondary btn-small">
            {tShell('actions.joinTeam')}
          </Link>
        )}
      </div>
      {teams.length === 0 ? (
        <Panel>
          <EmptyState
            picture={<Art scene="teamIdle" />}
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={{ href: '/onboarding', label: tShell('actions.joinTeam') }}
          />
        </Panel>
      ) : (
        <ul className="teams" aria-label={t('listTitle')}>
          {teams.map((team) => (
            <li key={team.clubId}>
              <article
                aria-label={team.clubName}
                style={sportStyle(team.sport)}
                data-flush
                className="panel team-panel"
              >
                <SportCourt sport={team.sport} />
                <SportBall sport={team.sport} size={84} />
                <div className="panel-in">
                  <h3>{team.clubName}</h3>
                  <p className="panel-note mt-0">
                    {[
                      sportName(team.sport),
                      tShell(`roles.${team.role}`),
                      team.clubId === activeClubId && t('active'),
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                  <p className="info-value mt-1">
                    {t('members', { count: team.activeMembers })}
                    {team.matches !== null && team.matches > 0 && (
                      <>, {t('matches', { count: team.matches })}</>
                    )}
                  </p>
                </div>
                <ClubLink
                  clubId={team.clubId}
                  activeClubId={activeClubId}
                  href="/dashboard"
                  className="team-cover"
                >
                  <span className="sr-only">{t('open', { team: team.clubName })}</span>
                </ClubLink>
              </article>
            </li>
          ))}
        </ul>
      )}
      {waiting.length > 0 && (
        <Panel id="waiting" title={t('waitingTitle')}>
          <ul className="tasks">
            {waiting.map((m) => (
              <li key={m.clubId}>
                <span className="task-words">
                  <b>{m.clubName}</b>
                  <span>
                    {sportName(m.sport)}, {t(m.status === 'leaving' ? 'leaving' : 'pending')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}
