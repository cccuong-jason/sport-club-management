import { DISCOVERY_LIMITS, GameFormat } from '@scm/contract'
import { getTranslations } from 'next-intl/server'
import { SportIcon } from '@/components/icons/Icon'
import { EmptyState, PageHeader, Section } from '@/components/layout/page'
import { fromOpenMatch } from '@/components/match/data'
import { MatchGrid } from '@/components/match/MatchCard'
import { Link } from '@/i18n/routing'
import { loadOpenGames, loadSports, loadTeams } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

const PAGE = DISCOVERY_LIMITS.pageMax

const segment = cn(
  'relative inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded px-3 text-sm font-semibold text-muted-foreground transition-colors duration-fast',
  'hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  'aria-[current=page]:bg-card aria-[current=page]:text-foreground',
  "aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-3 aria-[current=page]:after:bottom-1 aria-[current=page]:after:h-0.5 aria-[current=page]:after:rounded-full aria-[current=page]:after:bg-action aria-[current=page]:after:content-['']",
)

type Filter = { key: string; href: string; label: string; count: number | null; icon?: string }

/** A segmented control of links; the count is read out in brackets, not as a bare number. */
async function Segments({
  label,
  items,
  current,
}: {
  label: string
  items: Filter[]
  current: string
}) {
  const t = await getTranslations('Games')
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
      <ul className="inline-flex gap-1 rounded-md border bg-muted p-1">
        {items.map((f) => (
          <li key={f.key}>
            <Link
              href={f.href}
              aria-current={f.key === current ? 'page' : undefined}
              className={segment}
            >
              {f.icon && <SportIcon sport={f.icon} className="size-4" />}
              {f.label}
              {f.count !== null && (
                <>
                  <span
                    aria-hidden
                    className={cn(
                      'min-w-5 rounded-full bg-background px-1.5 text-center text-xs tabular-nums',
                      f.count === 0 && 'opacity-60',
                    )}
                  >
                    {f.count}
                  </span>
                  <span className="sr-only">({t('filterCount', { count: f.count })})</span>
                </>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/**
 * Open games ("keo") other teams posted, soonest first, filtered by sport and format. Sports come
 * from core's sports table; a match post is club against club (ADR 0052), so today every game is
 * a team match and the format control appears once core has a second format (ADR 0053).
 */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ sport?: string; format?: string }>
}) {
  const session = await requireSession()
  const params = await searchParams
  const now = new Date()
  const [t, tShell, tSports, tMatch, sports, all, teams] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Shell'),
    getTranslations('Sports'),
    getTranslations('Match'),
    loadSports(),
    loadOpenGames(session, { limit: PAGE }),
    loadTeams(session),
  ])
  const sport = sports.some((s) => s.id === params.sport) ? params.sport : undefined
  const parsedFormat = GameFormat.safeParse(params.format)
  const format = parsedFormat.success ? parsedFormat.data : undefined
  const formats = [...new Set(sports.flatMap((s) => s.formats))]

  // One page holds every open game in the window: count and filter it here. Past one page the
  // counts would be partial, so they are left out and a filter runs its own query.
  const complete = all.nextCursor === null
  const bySport = new Map<string, number>()
  const byFormat = new Map<string, number>()
  for (const i of all.items) {
    bySport.set(i.post.sport, (bySport.get(i.post.sport) ?? 0) + 1)
    byFormat.set(i.post.format, (byFormat.get(i.post.format) ?? 0) + 1)
  }
  const filtered =
    !sport && !format
      ? all
      : complete
        ? {
            ...all,
            items: all.items.filter(
              (i) => (!sport || i.post.sport === sport) && (!format || i.post.format === format),
            ),
          }
        : await loadOpenGames(session, { limit: PAGE, sport, format })
  const cards = filtered.items.map((i) =>
    fromOpenMatch(i, i.post.venue.venueId ? (filtered.venues[i.post.venue.venueId] ?? null) : null),
  )

  const query = (next: { sport?: string; format?: string }) => {
    const q = new URLSearchParams()
    if (next.sport) q.set('sport', next.sport)
    if (next.format) q.set('format', next.format)
    const s = q.toString()
    return s ? `/games?${s}` : '/games'
  }
  type SportKey = Parameters<typeof tSports>[0]
  const sportLabel = (id: string) => (tSports.has(id as SportKey) ? tSports(id as SportKey) : id)
  const sportFilters: Filter[] = [
    {
      key: 'all',
      href: query({ format }),
      label: t('filters.any'),
      count: complete ? all.items.length : null,
    },
    ...sports.map((s) => ({
      key: s.id,
      href: query({ sport: s.id, format }),
      label: sportLabel(s.id),
      count: complete ? (bySport.get(s.id) ?? 0) : null,
      icon: s.id,
    })),
  ]
  const formatFilters: Filter[] = [
    { key: 'all', href: query({ sport }), label: t('filters.anyFormat'), count: null },
    ...formats.map((f) => ({
      key: f,
      href: query({ sport, format: f }),
      label: tMatch(`formats.${f}`),
      count: complete ? (byFormat.get(f) ?? 0) : null,
    })),
  ]

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Section id="open-games" title={t('listTitle')} aside={t('count', { count: cards.length })}>
        <div className="mb-5 flex flex-col gap-2">
          <Segments label={t('filters.sport')} items={sportFilters} current={sport ?? 'all'} />
          {formats.length > 1 && (
            <Segments label={t('filters.format')} items={formatFilters} current={format ?? 'all'} />
          )}
        </div>
        {cards.length === 0 ? (
          <EmptyState
            title={t('empty')}
            body={teams.length === 0 ? t('emptyNoTeam') : t('emptyTeam')}
            action={
              teams.length === 0 ? { href: '/teams', label: tShell('actions.joinTeam') } : undefined
            }
          />
        ) : (
          <MatchGrid cards={cards} now={now} className="lg:grid-cols-2 min-[1920px]:grid-cols-3" />
        )}
      </Section>
    </div>
  )
}
