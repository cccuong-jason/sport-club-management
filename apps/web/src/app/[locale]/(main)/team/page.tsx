import { Icon } from '@/components/icons/Icon'
import { getTranslations } from 'next-intl/server'
import { Panel, StatRow } from '@/components/layout/parts'
import { EmptyState, Section } from '@/components/layout/page'
import { Art } from '@/components/art/Art'
import { castFor } from '@/components/art/pick'
import { SportHero } from '@/components/sport-art/SportHero'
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

/** The active club: its numbers, its next match and who is going, its people (ADR 0059). */
export default async function TeamPage() {
  const { session, ctx } = await requireClub()
  const [t, tSports, tShell, team] = await Promise.all([
    getTranslations('Team'),
    getTranslations('Sports'),
    getTranslations('Shell'),
    loadTeamPage(ctx),
  ])
  const club = session.activeClub!
  const [first, second, third] = castFor(club.clubId, 3)
  const isAdmin = ctx.role === 'admin'
  const active = team.members.filter((m) => m.status === 'active').length
  const kept = percent(team.noShowRate === null ? null : 1 - team.noShowRate)

  return (
    <>
      <SportHero
        sport={club.sport}
        size="short"
        className="hero-team"
        // The team's own three, by its id: nobody's portrait, and the same on every visit.
        // Three things to do and one ball, so they are not one figure in three colours.
        figures={
          <>
            <Art act="run" who={[first!]} />
            <Art act="wave" who={[second!]} after={0.5} />
            <Art sport={club.sport} who={third!} after={1.4} />
          </>
        }
        aria-labelledby="team-name"
      >
        <h1 id="team-name" className="hero-title break-words">
          {club.clubName}
        </h1>
        <p className="hero-line">
          {isSport(club.sport) ? tSports(club.sport) : club.sport}. {t(`hero.${ctx.role}`)}
        </p>
        <div className="hero-actions">
          {isAdmin ? (
            <>
              <Link href="/games?for=team" className="btn btn-primary">
                <Icon name="opponent" className="size-5" />
                {t('hero.findOpponent')}
              </Link>
              <a href="#add-member" className="btn btn-secondary">
                <Icon name="join" className="size-5" />
                {t('hero.addMember')}
              </a>
            </>
          ) : (
            <Link href="/events" className="btn btn-primary">
              <Icon name="day" className="size-5" />
              {tShell('actions.teamEvents')}
            </Link>
          )}
        </div>
      </SportHero>

      <div className="space-y-12 pt-9">
        <Panel>
          <StatRow
            label={t('stats.label')}
            stats={[
              { label: t('stats.members', { count: active }), value: active },
              { label: t('stats.upcoming', { count: team.upcoming }), value: team.upcoming },
              ...(kept === null ? [] : [{ label: t('stats.kept'), value: `${kept}%` }]),
            ]}
          />
        </Panel>
        <Section id="next" title={t('next.title')}>
          {team.next ? (
            <NextMatchPanel m={team.next} />
          ) : (
            <EmptyState
              title={t('next.empty')}
              action={
                isAdmin ? { href: '/games?for=team', label: t('hero.findOpponent') } : undefined
              }
            />
          )}
        </Section>
        <TeamList members={team.members} isAdmin={isAdmin} currentUserId={ctx.userId} />
      </div>
    </>
  )
}
