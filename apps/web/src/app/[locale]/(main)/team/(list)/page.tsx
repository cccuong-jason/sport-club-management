import { getTranslations } from 'next-intl/server'
import { Art } from '@/components/art/Art'
import { castFor } from '@/components/art/pick'
import { Dock, Panel, Stage, StatRow } from '@/components/layout/parts'
import { Approve } from '@/components/team/MemberActions'
import { NextMatchPanel } from '@/components/team/NextMatchPanel'
import { TeamList } from '@/components/team/TeamList'
import { Link } from '@/i18n/routing'
import { isSport, percent } from '@/lib/format'
import { requireClub } from '@/lib/server/session'
import { loadTeamPage } from '@/lib/server/team'

export async function generateMetadata() {
  const t = await getTranslations('Team.list')
  return { title: t('title') }
}

/** The active club: its numbers, its next match and who is going, its people (ADR 0078). */
export default async function TeamPage() {
  const { session, ctx } = await requireClub()
  const [t, tSports, tShell, tTeams, team] = await Promise.all([
    getTranslations('Team'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    getTranslations('Teams'),
    loadTeamPage(ctx),
  ])
  const club = session.activeClub!
  const [first, second, third] = castFor(club.clubId, 3)
  const isAdmin = ctx.role === 'admin'
  const active = team.members.filter((m) => m.status === 'active').length
  const kept = percent(team.noShowRate === null ? null : 1 - team.noShowRate)
  const waiting = isAdmin
    ? team.members.filter((m) => m.status === 'pending_approval' || m.status === 'leaving')
    : []

  return (
    <>
      <Stage
        sport={club.sport}
        back={{ href: '/teams', label: tTeams('title') }}
        // The team's own three, by its id: nobody's portrait, and the same on every visit.
        // Three things to do and one ball, so they are not one figure in three colours.
        figures={
          <>
            <Art act="run" who={[first!]} />
            <Art act="wave" who={[second!]} after={0.5} />
            <Art sport={club.sport} who={third!} after={1.4} />
          </>
        }
        title={club.clubName}
        titleId="team-name"
        line={isSport(club.sport) ? tSports(club.sport) : club.sport}
      />
      <div className="with-dock">
        <div className="panels">
          <Panel>
            <StatRow
              label={t('stats.label')}
              stats={[
                { label: t('stats.members', { count: active }), value: active },
                team.played === null
                  ? { label: t('stats.upcoming', { count: team.upcoming }), value: team.upcoming }
                  : { label: t('stats.played', { count: team.played }), value: team.played },
                ...(kept === null ? [] : [{ label: t('stats.kept'), value: `${kept}%` }]),
              ]}
            />
          </Panel>
          {waiting.length > 0 && (
            <Panel id="requests" title={t('list.waiting')} tone="attention">
              <ul className="tasks">
                {waiting.map((m) => (
                  <li key={m.userId}>
                    <Link href={`/team/${m.userId}`} className="task-words">
                      <b>{m.name}</b>
                      <span>{t(`status.${m.status}`)}</span>
                    </Link>
                    <Approve
                      member={{ userId: m.userId, name: m.name, status: m.status }}
                      look="btn-secondary btn-small"
                    />
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {team.next ? (
            <NextMatchPanel m={team.next} clubId={club.clubId} />
          ) : (
            <Panel id="next" title={t('next.title')}>
              <p className="panel-note mt-1">{t('next.empty')}</p>
            </Panel>
          )}
          <TeamList members={team.members} isAdmin={isAdmin} />
        </div>
        <Dock label={t('dock')}>
          <p className="dock-more panel-note mt-0">{t(`hero.${ctx.role}`)}</p>
          {isAdmin ? (
            <Link href="/games?for=team" className="btn btn-primary">
              {t('hero.findOpponent')}
            </Link>
          ) : (
            <Link href="/events" className="btn btn-primary">
              {tShell('actions.teamEvents')}
            </Link>
          )}
        </Dock>
      </div>
    </>
  )
}
