import { MatchPitchType } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { OpenGamesList } from '@/components/games/GameLists'
import { EmptyState, PageHeader, Section, labelClass } from '@/components/layout/page'
import { Link } from '@/i18n/routing'
import { loadOpenGames, loadTeams } from '@/lib/server/player'
import { requireSession } from '@/lib/server/session'
import { cn } from '@/lib/utils'

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

const PAGE = 50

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
  const [t, tShell, locale, open, teams] = await Promise.all([
    getTranslations('Games'),
    getTranslations('Shell'),
    getLocale(),
    loadOpenGames(session, { limit: PAGE, pitchType }),
    loadTeams(session),
  ])
  const chip =
    'inline-flex h-8 items-center rounded-full border px-3 text-sm font-medium transition-colors duration-fast hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:border-foreground aria-[current=true]:bg-foreground aria-[current=true]:text-background'
  const filters = [undefined, ...MatchPitchType.options]

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Section
        id="open-games"
        title={t('listTitle')}
        aside={t('count', { count: open.items.length })}
      >
        <nav aria-label={t('filters.label')} className="mb-4 flex flex-wrap items-center gap-2">
          <span className={cn(labelClass, 'mr-1')}>{t('filters.label')}</span>
          {filters.map((f) => (
            <Link
              key={f ?? 'all'}
              href={f ? `/games?pitchType=${f}` : '/games'}
              aria-current={f === pitchType ? 'true' : undefined}
              className={chip}
            >
              {f ? t(`pitchTypes.${f}`) : t('filters.any')}
            </Link>
          ))}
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
          <div className="max-h-[calc(100vh-16rem)] min-h-64 overflow-y-auto">
            <OpenGamesList items={open.items} locale={locale} />
          </div>
        )}
      </Section>
    </div>
  )
}
