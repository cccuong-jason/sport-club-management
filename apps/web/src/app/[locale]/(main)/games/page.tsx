import { getTranslations } from 'next-intl/server'
import { SportIcon } from '@/components/icons/Icon'
import { EmptyState, PageHeader, Section } from '@/components/layout/page'
import { MatchGrid } from '@/components/match/MatchCard'
import { Plus } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { captainOf, loadTeamMatches } from '@/lib/server/games'
import { loadGamesFeed } from '@/lib/server/games-feed'
import { loadSports } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

const DAYS = 14

type Filter = { key: string; href: string; label: string; count: number | null; icon?: string }

/** A row of filters as links; the count is read out in brackets, not as a bare number. */
async function Filters({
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
    <nav
      aria-label={label}
      className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
    >
      <ul className="flex w-max gap-1 lg:w-auto lg:flex-wrap">
        {items.map((f) => (
          <li key={f.key}>
            <Link
              href={f.href}
              aria-current={f.key === current ? 'page' : undefined}
              className="chip"
            >
              {f.icon && <SportIcon sport={f.icon} className="size-4" />}
              {f.label}
              {f.count !== null && (
                <>
                  <span aria-hidden className="tabular-nums">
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
 * Games to play, soonest first. A player sees games they can join themselves (ADR 0053); match
 * posts between clubs (ADR 0052) show only to someone who runs a team, on their own tab.
 */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ sport?: string; for?: string }>
}) {
  const session = await requireSession()
  const params = await searchParams
  const now = new Date()
  const captain = captainOf(session)
  const forTeam = captain !== null && params.for === 'team'
  const [t, tSports, sports, list] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Sports'),
    loadSports(),
    forTeam ? loadTeamMatches(session, DAYS) : loadGamesFeed(session, DAYS),
  ])
  const sport = sports.some((s) => s.id === params.sport) ? params.sport : undefined
  const bySport = new Map<string, number>()
  for (const c of list.cards) bySport.set(c.sport, (bySport.get(c.sport) ?? 0) + 1)
  const cards = sport ? list.cards.filter((c) => c.sport === sport) : list.cards

  const query = (next: { sport?: string; team?: boolean }) => {
    const q = new URLSearchParams()
    if (next.team) q.set('for', 'team')
    if (next.sport) q.set('sport', next.sport)
    const s = q.toString()
    return s ? `/games?${s}` : '/games'
  }
  type SportKey = Parameters<typeof tSports>[0]
  const count = (n: number) => (list.complete ? n : null)
  const sportFilters: Filter[] = [
    {
      key: 'all',
      href: query({ team: forTeam }),
      label: t('filters.any'),
      count: count(list.cards.length),
    },
    ...sports.map((s) => ({
      key: s.id,
      href: query({ sport: s.id, team: forTeam }),
      label: tSports.has(s.id as SportKey) ? tSports(s.id as SportKey) : s.id,
      count: count(bySport.get(s.id) ?? 0),
      icon: s.id,
    })),
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        subtitle={forTeam ? t('subtitleTeam', { team: captain.name }) : t('subtitle')}
        aside={
          <Link href="/games/new" className="btn btn-primary">
            <Plus aria-hidden className="size-4" />
            {t('create')}
          </Link>
        }
      />
      {captain && (
        <Filters
          label={t('filters.who')}
          current={forTeam ? 'team' : 'me'}
          items={[
            { key: 'me', href: query({}), label: t('filters.forMe'), count: null },
            { key: 'team', href: query({ team: true }), label: t('filters.forTeam'), count: null },
          ]}
        />
      )}
      <Section
        id="open-games"
        title={t('listTitle')}
        aside={list.complete ? t('count', { count: cards.length }) : null}
      >
        <div className="mb-4">
          <Filters label={t('filters.sport')} items={sportFilters} current={sport ?? 'all'} />
        </div>
        {cards.length === 0 ? (
          <EmptyState
            title={t('empty')}
            body={forTeam ? t('emptyTeam') : t('emptyOpenOne')}
            action={forTeam ? undefined : { href: '/games/new', label: t('create') }}
          />
        ) : (
          <MatchGrid
            cards={cards}
            now={now}
            captain={captain}
            className="sm:grid-cols-2 xl:grid-cols-3 min-[1920px]:grid-cols-4"
          />
        )}
      </Section>
    </div>
  )
}
