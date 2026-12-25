import '@/styles/landing.css'
import type { Metadata } from 'next'
import { auth } from '@clerk/nextjs/server'
import { getMessages, getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { connection } from 'next/server'
import { Art } from '@/components/art/Art'
import { castFor } from '@/components/art/pick'
import { LEVEL_PICTURES, LevelPicture } from '@/components/brand/LevelPicture'
import { Player } from '@/components/brand/Player'
import { Answers } from '@/components/landing/Answers'
import { CityDrawing } from '@/components/landing/CityDrawing'
import { Finder, type FinderProps } from '@/components/landing/Finder'
import { toView } from '@/components/landing/finder-view'
import { Footer } from '@/components/landing/Footer'
import { LandingHeader } from '@/components/landing/LandingHeader'
import type { AreaView, Copy } from '@/components/landing/view'
import { routing } from '@/i18n/locales'
import { AREAS, DRAWN, isDrawn } from '@/lib/cities'
import { CITY_SHAPES } from '@/lib/city-shapes'
import { isClerkConfigured } from '@/lib/clerk-env'
import { CITY_IDS, defaultCity, findGames, LEVELS, parseChoices, sportsByGames } from '@/lib/finder'
import { formatFullDate, formatWeekday } from '@/lib/format'
import { dateStrip, dayDate } from '@/lib/games-map'
import { loadLandingGames } from '@/lib/server/landing'

/** The days a visitor picks from: a week, today first. */
const DAYS = 7
/** Two who are in, beside the kit of the free place; nobody twice on the page. */
const LINE = castFor(
  'landing',
  2,
  Object.values(LEVEL_PICTURES).flatMap((p) => p.who),
)

type Props = {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  // Choices are a view of one page, not pages of their own.
  return {
    alternates: {
      canonical: `/${locale}`,
      languages: Object.fromEntries(routing.locales.map((l) => [l, `/${l}`])),
    },
  }
}

/**
 * The public landing page (ADR 0063): say what suits you, see the game on the map, join. The server
 * draws the answer to the address; `Finder` answers every next choice in place.
 */
export default async function LandingPage({ params, searchParams }: Props) {
  const { userId } = isClerkConfigured() ? await auth() : { userId: null }
  if (userId) redirect('/home')
  await connection()
  const [{ locale }, query, t, tMatch, tSports, messages] = await Promise.all([
    params,
    searchParams,
    getTranslations('Landing'),
    getTranslations('Match'),
    getTranslations('Sports'),
    getMessages(),
  ])
  const now = new Date()
  const days = dateStrip(now, DAYS)
  const choices = parseChoices(query, days, AREAS)

  const all = await loadLandingGames(now)
  // A list that was cut may miss games of the sport they picked: read those alone too.
  const own = all.until && choices.sport ? await loadLandingGames(now, choices.sport) : all
  const open = own === all || own.failed ? all : own
  const seen = new Set(all.games.map((g) => g.id))
  const games = [...all.games, ...open.games.filter((g) => !seen.has(g.id))].map((g) =>
    toView(g, { t: tMatch, tSports, locale, now }),
  )

  const city = choices.city ?? defaultCity(games)
  const areas: AreaView[] = AREAS.map((a) => ({
    ...a,
    label: t(`areas.${a.id}` as 'areas.quan-1'),
  }))
  // Templates, filled in by the finder.
  const { copy, ui } = (messages as { Landing: { copy: Copy; ui: FinderProps['ui'] } }).Landing
  const cities = CITY_IDS.map((id) => ({ id, label: t(`cities.${id}`) }))
  const cityName = (id: string) => cities.find((c) => c.id === id)!.label
  const found = findGames(games, city, { choices, me: null, areas })
  const sport = choices.sport ?? found.best?.game.sport ?? 'football'
  const title = t('title')

  return (
    <div className="landing-page">
      <LandingHeader choices={choices} />
      <Finder
        locale={locale}
        title={title}
        lead={t('lead')}
        choices={choices}
        city={city}
        drawn={
          isDrawn(city)
            ? {
                box: CITY_SHAPES[city].box,
                width: CITY_SHAPES[city].width,
                height: CITY_SHAPES[city].height,
                drawing: <CityDrawing city={city} chosen={choices.area} />,
                label: cityName(city),
              }
            : null
        }
        cities={cities}
        boxes={DRAWN.map((id) => ({ id, box: CITY_SHAPES[id].box }))}
        games={games}
        until={open.until}
        cutAt={all.until}
        failed={all.failed}
        sports={sportsByGames(
          games.filter((g) => seen.has(g.id)),
          city,
        ).map((id) => ({
          id,
          label: tSports(id),
        }))}
        days={days.map((key, i) => {
          const date = dayDate(key)
          return {
            key,
            label: formatFullDate(date, locale),
            short:
              i === 0
                ? tMatch('day.today')
                : i === 1
                  ? tMatch('day.tomorrow')
                  : `${formatWeekday(date, locale)} ${Number(key.slice(8))}`,
          }
        })}
        levels={LEVELS.map(({ id }) => ({
          id,
          label: t(`levels.${id}`),
          figure: <LevelPicture level={id} />,
        }))}
        areas={areas}
        copy={copy}
        ui={ui}
        kit={{
          stand: <Player sport={sport} move="stand" />,
          run: <Player sport={sport} move="run" />,
        }}
        line={
          <>
            {LINE.map((who) => (
              <Art key={who} stands={who} still />
            ))}
            <Player sport={sport} move="look" />
          </>
        }
        opener={<Art act="phone" />}
      >
        <Answers
          found={found}
          partial={open.until !== null}
          words={{ copy, areas, choices, mine: false, locale }}
        />
      </Finder>
      <Footer />
    </div>
  )
}
