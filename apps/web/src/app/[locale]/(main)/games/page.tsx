import { DISCOVERY_LIMITS, type OpenMatchItem } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import { GameDayGroup, GameListItem, GamesMapShell } from '@/components/games-map/GamesMapShell'
import { DateStrip, EmptyArea, SportChips, type StripDay } from '@/components/games-map/MapFilters'
import { weekdayDate, whenKey } from '@/components/games-map/time'
import { fromOpenMatch } from '@/components/match/data'
import { MatchCard } from '@/components/match/MatchCard'
import {
  boxAround,
  dateStrip,
  dayDate,
  fetchBox,
  pinFor,
  vnDayKey,
  type MapBox,
} from '@/lib/games-map'
import {
  INITIAL_HALF_DEG,
  STRIP_DAYS,
  initialMapView,
  loadGamesMap,
  loadSportIds,
  parseBoxParam,
  parseFilters,
} from '@/lib/server/games-map'
import { requireSession } from '@/lib/server/session'

/** No web flow creates an open game yet; teams is where a captain starts (open question). */
const CREATE_HREF = '/teams'

const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

/** The box twice as wide and tall (a zoom-out by one step on a map that cannot zoom). */
const zoomedOut = (b: MapBox): MapBox => {
  const h = (b.maxLat - b.minLat) / 2
  const w = (b.maxLng - b.minLng) / 2
  return { minLat: b.minLat - h, minLng: b.minLng - w, maxLat: b.maxLat + h, maxLng: b.maxLng + w }
}

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

/**
 * Find a game (ADR 0055): open games on a map, with the list of match cards beside it (below
 * it in a sheet on phones). The URL holds the view and the filters, so a view can be shared
 * and the list works without JavaScript; the map island only changes the URL.
 */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ box?: string; sport?: string; day?: string }>
}) {
  const session = await requireSession()
  const params = await searchParams
  const now = new Date()
  const [sports, locale, t, tSports, tGames] = await Promise.all([
    loadSportIds(),
    getLocale(),
    getTranslations('GamesMap'),
    getTranslations('Sports'),
    getTranslations('Games'),
  ])
  const filters = parseFilters(params, sports, now)
  const view =
    parseBoxParam(params.box) ?? boxAround((await initialMapView(session)).centre, INITIAL_HALF_DEG)
  const box = fetchBox(view, DISCOVERY_LIMITS.matchMaxBoxDeg)
  const data = await loadGamesMap(session, box, filters)

  // Filter links; the map island swaps in its current view when one is followed.
  const href = (next: { sport?: string | null; day?: string | null; box?: MapBox }) => {
    const f = { ...filters, ...next }
    const q = new URLSearchParams({ box: boxParam(next.box ?? view) })
    if (f.sport) q.set('sport', f.sport)
    if (f.day) q.set('day', f.day)
    return `/${locale}/games?${q}`
  }
  const weekday = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'vi-VN', {
    weekday: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  })
  const strip: StripDay[] = dateStrip(now, STRIP_DAYS).map((key, i) => {
    const date = dayDate(key)
    return {
      key,
      weekday: i === 0 ? t('days.today') : weekday.format(date),
      day: key.slice(8, 10),
      label: i === 0 ? t('days.today') : weekdayDate(date.toISOString(), locale),
    }
  })
  const sportLabel = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id

  // The list by Vietnam day, soonest first (the order core returns).
  const days = new Map<string, OpenMatchItem[]>()
  for (const item of data.items) {
    const day = vnDayKey(new Date(item.post.startsAt))
    days.set(day, [...(days.get(day) ?? []), item])
  }
  const dayTitle = (items: OpenMatchItem[]) => {
    const start = items[0]!.post.startsAt
    const w = whenKey(start, now)
    return w === 'tonight' ? t('when.today') : w ? t(`when.${w}`) : weekdayDate(start, locale)
  }

  return (
    <GamesMapShell
      title={tGames('title')}
      pins={data.pins}
      loadedBox={box}
      viewBox={view}
      filters={filters}
      sportFilter={
        <SportChips
          sports={sports}
          current={filters.sport}
          href={href}
          label={t('sports.label')}
          allLabel={t('sports.all')}
          sportLabel={sportLabel}
        />
      }
      dayFilter={
        <DateStrip
          days={strip}
          current={filters.day}
          href={href}
          label={t('days.label')}
          allLabel={t('days.all')}
        />
      }
      days={strip.map(({ key, label }) => ({ key, label }))}
      nowIso={now.toISOString()}
      maxBoxDeg={DISCOVERY_LIMITS.matchMaxBoxDeg}
      createHref={CREATE_HREF}
      unplaced={data.unplaced}
      more={data.more}
      empty={
        <EmptyArea
          title={
            filters.day
              ? t('empty.titleDay', {
                  day: strip.find((d) => d.key === filters.day)?.label ?? filters.day,
                })
              : t('empty.title')
          }
          body={t('empty.body')}
          zoomOut={{ href: href({ box: zoomedOut(view) }), label: t('empty.zoomOut') }}
          allDays={filters.day ? { href: href({ day: null }), label: t('empty.allDays') } : null}
          allSports={
            filters.sport ? { href: href({ sport: null }), label: t('empty.allSports') } : null
          }
          create={{ href: CREATE_HREF, label: t('create') }}
        />
      }
    >
      {[...days].map(([day, items]) => (
        <GameDayGroup
          key={day}
          title={dayTitle(items)}
          locations={items.map((i) => i.post.venue.location)}
        >
          {items.map((item) => {
            const venueId = item.post.venue.venueId
            const pin = pinFor(data.pins, item.post.venue)
            return (
              <GameListItem
                key={item.post.id}
                pinKey={pin?.key ?? null}
                location={item.post.venue.location}
              >
                <MatchCard
                  d={fromOpenMatch(item, venueId ? (data.venues[venueId] ?? null) : null)}
                  now={now}
                />
              </GameListItem>
            )
          })}
        </GameDayGroup>
      ))}
      {data.elsewhere.length > 0 && (
        <GameDayGroup title={t('elsewhere')} locations={data.elsewhere.map(() => null)}>
          {data.elsewhere.map((item) => (
            <GameListItem key={item.post.id} pinKey={null} location={null}>
              <MatchCard d={fromOpenMatch(item, null)} now={now} />
            </GameListItem>
          ))}
        </GameDayGroup>
      )}
    </GamesMapShell>
  )
}
