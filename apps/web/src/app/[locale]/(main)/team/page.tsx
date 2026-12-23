import { CalendarDays, ShieldCheck, Swords, Trophy, UserPlus, UserRound } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { BigStats } from '@/components/layout/BigStats'
import { EmptyState, Section } from '@/components/layout/page'
import { CompactVnd } from '@/components/match/CompactVnd'
import { SportHero } from '@/components/sport-art/SportArt'
import { NextMatchPanel } from '@/components/team/NextMatchPanel'
import { TeamList } from '@/components/team/TeamList'
import { Chip, Chips } from '@/components/ui/chip'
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
  const isAdmin = ctx.role === 'admin'
  const active = team.members.filter((m) => m.status === 'active').length
  const kept = percent(team.noShowRate === null ? null : 1 - team.noShowRate)

  return (
    <>
      <SportHero
        sport={club.sport}
        size="short"
        className="hero-tabbed"
        aria-labelledby="team-name"
      >
        <h1 id="team-name" className="hero-title break-words">
          {club.clubName}
        </h1>
        <Chips className="mt-3">
          <Chip icon={Trophy}>{isSport(club.sport) ? tSports(club.sport) : club.sport}</Chip>
          <Chip icon={isAdmin ? ShieldCheck : UserRound}>{tShell(`roles.${ctx.role}`)}</Chip>
        </Chips>
        <div className="hero-actions">
          {isAdmin ? (
            <>
              <Link href="/games?for=team" className="btn btn-light">
                <Swords className="size-5" aria-hidden />
                {t('hero.findOpponent')}
              </Link>
              <a href="#add-member" className="btn btn-scrim">
                <UserPlus className="size-5" aria-hidden />
                {t('hero.addMember')}
              </a>
            </>
          ) : (
            <Link href="/events" className="btn btn-light">
              <CalendarDays className="size-5" aria-hidden />
              {tShell('actions.teamEvents')}
            </Link>
          )}
        </div>
      </SportHero>

      <div className="space-y-12 pt-9">
        <BigStats
          sport={club.sport}
          label={t('stats.label')}
          stats={[
            { label: t('stats.members', { count: active }), value: active },
            { label: t('stats.upcoming', { count: team.upcoming }), value: team.upcoming },
            ...(kept === null ? [] : [{ label: t('stats.kept'), value: `${kept}%` }]),
            { label: t('stats.fund'), value: <CompactVnd amount={team.balance} /> },
          ]}
        />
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
