import '@/styles/landing/common.css'
import '@/styles/landing/header.css'
import '@/styles/landing/room.css'
import '@/styles/landing/days.css'
import '@/styles/landing/areas.css'
import '@/styles/landing/numbers.css'
import '@/styles/landing/city.css'
import '@/styles/landing/story.css'
import '@/styles/landing/edges.css'
import '@/styles/landing/to-top.css'
import '@/styles/landing/team.css'
import '@/styles/landing/after.css'
import '@/styles/landing/features.css'
import '@/styles/landing/sports.css'
import '@/styles/landing/gallery.css'
import '@/styles/landing/showcase.css'
import '@/styles/landing/handoff.css'
import '@/styles/landing/questions.css'
import '@/styles/landing/last-call.css'
import '@/styles/landing/foot.css'
import type { Metadata } from 'next'
import { auth } from '@clerk/nextjs/server'
import { getMessages, getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { connection } from 'next/server'
import { AfterGame } from '@/components/landing/AfterGame'
import { Features } from '@/components/landing/Features'
import { Finder, type FinderProps } from '@/components/landing/Finder'
import { toView } from '@/components/landing/finder-view'
import { Footer } from '@/components/landing/Footer'
import { Gallery } from '@/components/landing/Gallery'
import { Handoff } from '@/components/landing/Handoff'
import { LandingHeader } from '@/components/landing/LandingHeader'
import { LastCall } from '@/components/landing/LastCall'
import { Numbers } from '@/components/landing/Numbers'
import { Questions } from '@/components/landing/Questions'
import { ToTop } from '@/components/landing/ToTop'
import { Edge, Seam } from '@/components/landing/Seam'
import { Showcase } from '@/components/landing/Showcase'
import { Team } from '@/components/landing/Team'
import type { AreaView, Copy, DayView } from '@/components/landing/view'
import { routing } from '@/i18n/locales'
import { AREAS } from '@/lib/cities'
import { isClerkConfigured } from '@/lib/clerk-env'
import {
  CITY_IDS,
  defaultCity,
  FINDER_SPORTS,
  isAreaCode,
  isRead,
  LEVELS,
  parseChoices,
  type Choices,
} from '@/lib/finder'
import { areaViewOf, placeGames, provinceViews } from '@/lib/server/finder-areas'
import { finderDays } from '@/lib/finder-days'
import { formatFullDate, formatWeekday } from '@/lib/format'
import { dayDate } from '@/lib/games-map'
import { loadLandingDays, loadLandingGames } from '@/lib/server/landing'

/** The bar offers this many days as links; its calendar, and the address, any of the thirty-one. */
const WEEK = 7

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
 * The public landing page (ADR 0063, 0081): say what suits you, see which courts are lit, join. The
 * server draws the answer to the address; `Finder` answers every next choice in place.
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
  const days = finderDays(now)
  const asked = parseChoices(query, days, AREAS)
  const onMap = await areaViewOf(asked.area)
  const code = onMap?.id ?? null
  const choices: Choices = onMap
    ? { ...asked, city: onMap.city }
    : isAreaCode(asked.area)
      ? { ...asked, area: null }
      : asked

  const all = await loadLandingGames(now)
  // A list that was cut may miss games of the sport or the area they picked: read those alone too.
  const own =
    all.until && (choices.sport || code) ? await loadLandingGames(now, choices.sport, code) : all
  const open = own === all || own.failed ? all : own
  // And of the later days they picked.
  const unread = choices.days.filter((d) => !isRead(d, open.until))
  const later = unread.length
    ? await loadLandingDays(now, choices.sport, unread, code)
    : { games: [], read: [] }
  const unique = new Map([...all.games, ...open.games, ...later.games].map((g) => [g.id, g]))
  const [placed, provinces] = await Promise.all([
    placeGames([...unique.values()]),
    provinceViews(locale),
  ])
  const games = [...unique.values()].map((g) =>
    toView(g, { t: tMatch, tSports, locale, now }, placed.get(g.id)),
  )

  const areas: AreaView[] = AREAS.map((a) => ({
    ...a,
    label: t(`areas.${a.id}` as 'areas.quan-1'),
  }))
  if (onMap) areas.push(onMap)
  // Templates, filled in by the finder.
  const { copy, ui } = (messages as { Landing: { copy: Copy; ui: FinderProps['ui'] } }).Landing
  const dayViews: DayView[] = days.map((key, i) => {
    const date = dayDate(key)
    const weekday = formatWeekday(date, locale)
    // Another month than today's says so: "Sat 2/1".
    const month = key.slice(0, 7) === days[0]!.slice(0, 7) ? '' : `/${Number(key.slice(5, 7))}`
    const said = i === 0 ? tMatch('day.today') : i === 1 ? tMatch('day.tomorrow') : null
    return {
      key,
      label: formatFullDate(date, locale),
      short: said ?? `${weekday} ${Number(key.slice(8))}${month}`,
      top: i === 0 ? tMatch('day.today') : weekday,
    }
  })
  const until = (at: string | null) => at && { at, label: formatFullDate(at, locale) }

  return (
    <div className="landing-page">
      <LandingHeader choices={choices} />
      <Finder
        locale={locale}
        title={t('title')}
        lead={t('lead')}
        board={<Numbers />}
        choices={choices}
        city={choices.city ?? defaultCity(games)}
        cities={CITY_IDS.map((id) => ({ id, label: t(`cities.${id}`) }))}
        provinces={provinces}
        games={games}
        until={until(open.until) || null}
        cutAt={until(all.until) || null}
        read={later.read}
        failed={all.failed}
        sports={Object.fromEntries(FINDER_SPORTS.map((id) => [id, tSports(id)]))}
        days={dayViews}
        week={WEEK}
        levels={Object.fromEntries(LEVELS.map(({ id }) => [id, t(`levels.${id}`)]))}
        areas={areas}
        copy={copy}
        ui={ui}
        sportsTitle={t('sports.title')}
        sportsBody={t('sports.body')}
        story={
          <>
            <Seam ball="football" />
            <Team />
            <Edge to="after" />
            <AfterGame />
            <Features />
            <Edge to="sports" />
          </>
        }
        end={
          <>
            <Edge to="gallery" />
            <Gallery />
            <Showcase />
            <Edge to="handoff" />
            <Handoff />
            <Edge to="faq" />
            <Seam ball="basketball" />
            <Questions />
            <Edge to="last">
              <i />
              <i />
            </Edge>
            <LastCall />
          </>
        }
      />
      <Footer />
      <ToTop />
    </div>
  )
}
