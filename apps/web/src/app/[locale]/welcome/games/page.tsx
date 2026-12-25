import { Icon } from '@/components/icons/Icon'
import { getLocale, getMessages, getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { Court } from '@/components/brand/Court'
import { OwnFigure } from '@/components/brand/OwnFigure'
import type { Copy, Told } from '@/components/landing/view'
import { hasPlaceToTake, type MatchCardData } from '@/components/match/data'
import { MatchCard } from '@/components/match/MatchCard'
import { sportStyle } from '@/components/sport-art/SportArt'
import { WelcomeGames } from '@/components/welcome/WelcomeGames'
import { Link } from '@/i18n/routing'
import { placeOf } from '@/lib/cities'
import { FINDER_SPORTS, findGames, NO_CHOICES } from '@/lib/finder'
import { formatDayMonth, formatWeekday, givenName } from '@/lib/format'
import { vnDayKey } from '@/lib/games-map'
import { dayWord } from '@/lib/kickoff'
import { areaViews } from '@/lib/server/areas'
import { loadGamesFeed } from '@/lib/server/games-feed'
import { loadOwnCard } from '@/lib/server/player'
import { loadPreferences, suitLevelOf } from '@/lib/server/preferences'
import { requireSession } from '@/lib/server/session'

const DAYS = 14
/** Cards drawn for the device to choose three from. */
const CARDS = 18

export async function generateMetadata() {
  const t = await getTranslations('Welcome.games')
  return { title: t('list') }
}

/** One of each area in turn, so that wherever they are, a near one is among the cards. */
function spread<G extends { area: string | null }>(games: readonly G[], max: number): G[] {
  const seen = new Map<string | null, number>()
  const turn = new Map(
    games.map((g) => {
      const n = seen.get(g.area) ?? 0
      seen.set(g.area, n + 1)
      return [g, n] as const
    }),
  )
  return [...games].sort((a, b) => turn.get(a)! - turn.get(b)!).slice(0, max)
}

/** The games that suit what a new player just said (ADR 0064), and themselves in their shirt. */
export default async function WelcomeGamesPage() {
  const session = await requireSession()
  const now = new Date()
  const [prefs, feed, card, areas, t, tMatch, tSports, messages, locale] = await Promise.all([
    loadPreferences(session),
    loadGamesFeed(session, DAYS),
    loadOwnCard(session),
    areaViews(),
    getTranslations('Welcome.games'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getMessages(),
    getLocale(),
  ])
  if (!prefs) redirect(`/${locale}/welcome`)

  const sports = FINDER_SPORTS.filter((s) => prefs.sports.includes(s)).sort(
    (a, b) => prefs.sports.indexOf(a) - prefs.sports.indexOf(b),
  )
  const level = suitLevelOf(prefs)
  const told = (d: MatchCardData): Told & { d: MatchCardData } => {
    const word = dayWord(d.startsAt, now)
    const date = `${formatWeekday(d.startsAt, locale)} ${formatDayMonth(d.startsAt, locale)}`
    const when = word ? tMatch(`day.${word}`) : date
    const sport = d.sport as Parameters<typeof tSports>[0]
    return {
      d,
      id: d.id,
      sport: d.sport,
      sportName: tSports.has(sport) ? tSports(sport) : d.sport,
      startsAt: d.startsAt.toISOString(),
      day: vnDayKey(d.startsAt),
      levelMin: d.levelMin,
      levelMax: d.levelMax,
      at: d.venue.location,
      ...placeOf(d.venue),
      when,
      whenInside: word ? when.toLocaleLowerCase(locale) : date,
    }
  }
  const open = feed.cards.filter((d) => d.myPlace !== null || hasPlaceToTake(d)).map(told)
  // The best by all but the place, which the server is not told; then what comes closest.
  const { fit } = findGames(open, null, {
    choices: { ...NO_CHOICES, level },
    me: null,
    areas,
    sports: sports.length ? sports : undefined,
  })
  const fitting = fit.map((j) => j.game)
  const drawn = [
    ...spread(fitting, CARDS),
    ...spread(
      open.filter((g) => !fitting.includes(g)),
      CARDS,
    ),
  ].slice(0, CARDS)
  const sport = sports[0] ?? null

  return (
    <main className="welcome-end" style={sportStyle(sport)}>
      <WelcomeGames
        games={drawn.map(({ d, ...g }) => ({ ...g, card: <MatchCard d={d} now={now} /> }))}
        sports={sports}
        level={level}
        areas={areas}
        copy={(messages as { Landing: { copy: Copy } }).Landing.copy}
        name={givenName(session.name)}
        locale={locale}
        figure={
          <>
            <Court sport={sport} />
            <OwnFigure
              sport={sport}
              name={session.name}
              figure={prefs.figure}
              move="play"
              className="welcome-own"
            />
          </>
        }
        offer={
          !card && (
            <section aria-labelledby="card-offer">
              <h2 id="card-offer" className="section-title">
                {t('card')}
              </h2>
              <p>{t('cardBody')}</p>
              <Link href="/profile" className="welcome-open">
                {t('cardCta')}
              </Link>
            </section>
          )
        }
        home={
          <Link href="/home" className="btn btn-primary">
            {t('home')}
            <Icon name="right" className="size-[1.125rem]" />
          </Link>
        }
      />
    </main>
  )
}
