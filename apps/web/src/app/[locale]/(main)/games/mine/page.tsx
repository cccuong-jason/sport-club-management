import { getTranslations } from 'next-intl/server'
import { AgendaList } from '@/components/games/GameLists'
import { EmptyState, PageHeader, Section } from '@/components/layout/page'
import { loadAgenda } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('mineTitle') }
}

const DAYS = 30

/** The player's upcoming matches and sessions across every team, soonest first. */
export default async function MyGamesPage() {
  const session = await requireSession()
  const [t, tShell, agenda] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Shell'),
    loadAgenda(session, DAYS),
  ])
  const hasTeam = session.memberships.some((m) => m.status === 'active')

  return (
    <div className="space-y-10">
      <PageHeader title={t('mineTitle')} subtitle={t('mineSubtitle')} />
      <Section
        id="agenda"
        title={t('upcoming')}
        aside={t('mineAside', { count: agenda.length, days: DAYS })}
      >
        {agenda.length === 0 ? (
          <EmptyState
            title={hasTeam ? t('mineEmpty') : t('mineNoTeam')}
            action={
              hasTeam
                ? { href: '/games', label: tShell('actions.findGame') }
                : { href: '/teams', label: tShell('actions.joinTeam') }
            }
          />
        ) : (
          <AgendaList items={agenda} activeClubId={session.ctx?.clubId ?? null} now={new Date()} />
        )}
      </Section>
    </div>
  )
}
