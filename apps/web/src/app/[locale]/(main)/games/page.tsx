import { DISCOVERY_LIMITS, MatchPitchType } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { FixtureGrid } from '@/components/games/FixtureCard'
import { EmptyState, PageHeader, Section } from '@/components/layout/page'
import { Link } from '@/i18n/routing'
import { loadOpenGames, loadTeams } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

const PAGE = DISCOVERY_LIMITS.pageMax

const segment = cn(
  'relative inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-md px-3 text-sm font-semibold text-muted-foreground transition-colors duration-fast',
  'hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  'aria-[current=page]:bg-card aria-[current=page]:text-foreground',
  "aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-3 aria-[current=page]:after:bottom-1 aria-[current=page]:after:h-0.5 aria-[current=page]:after:rounded-full aria-[current=page]:after:bg-action aria-[current=page]:after:content-['']",
)

/** Open games ("keo") other teams posted, soonest first, filtered by pitch type. */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ pitchType?: string }>
}) {
  const session = await requireSession()
  const { pitchType: raw } = await searchParams
  const parsed = MatchPitchType.safeParse(raw)
  const pitchType = parsed.success ? parsed.data : undefined
  const now = new Date()
  const [t, tShell, all, teams] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Shell'),
    loadOpenGames(session, { limit: PAGE }),
    loadTeams(session),
  ])
  // One page holds every open game in the window: count and filter it here. Past one page the
  // counts would be partial, so they are left out and a filter runs its own query.
  const complete = all.nextCursor === null
  const counts = new Map<string, number>()
  for (const i of all.items) counts.set(i.post.pitchType, (counts.get(i.post.pitchType) ?? 0) + 1)
  const open = !pitchType
    ? all
    : complete
      ? { ...all, items: all.items.filter((i) => i.post.pitchType === pitchType) }
      : await loadOpenGames(session, { limit: PAGE, pitchType })
  const filters = [undefined, ...MatchPitchType.options]

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Section
        id="open-games"
        title={t('listTitle')}
        aside={t('count', { count: open.items.length })}
      >
        <nav
          aria-label={t('filters.label')}
          className="-mx-4 mb-5 overflow-x-auto px-4 lg:mx-0 lg:px-0"
        >
          <ul className="inline-flex gap-1 rounded-lg border bg-muted p-1">
            {filters.map((f) => {
              const count = complete ? (f ? (counts.get(f) ?? 0) : all.items.length) : null
              return (
                <li key={f ?? 'all'}>
                  <Link
                    href={f ? `/games?pitchType=${f}` : '/games'}
                    aria-current={f === pitchType ? 'page' : undefined}
                    className={segment}
                  >
                    {f ? t(`pitchTypes.${f}`) : t('filters.any')}
                    {count !== null && (
                      <>
                        <span
                          aria-hidden
                          className={cn(
                            'min-w-5 rounded-full bg-background px-1.5 text-center text-xs tabular-nums',
                            count === 0 && 'opacity-60',
                          )}
                        >
                          {count}
                        </span>
                        <span className="sr-only">({t('filterCount', { count })})</span>
                      </>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
        {open.items.length === 0 ? (
          <EmptyState
            title={t('empty')}
            body={teams.length === 0 ? t('emptyNoTeam') : t('emptyTeam')}
            action={
              teams.length === 0 ? { href: '/teams', label: tShell('actions.joinTeam') } : undefined
            }
          />
        ) : (
          <FixtureGrid
            items={open.items}
            venues={open.venues}
            now={now}
            className="lg:grid-cols-2 min-[1920px]:grid-cols-3"
          />
        )}
      </Section>
    </div>
  )
}
