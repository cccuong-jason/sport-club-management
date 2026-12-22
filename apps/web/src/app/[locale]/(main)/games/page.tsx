import { DISCOVERY_LIMITS } from '@scm/contract'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { GameDayGroup, GameListItem, GamesMapShell } from '@/components/games-map/GamesMapShell'
import { Icon } from '@/components/icons/Icon'
import { DateStrip, EmptyArea, SportChips, type StripDay } from '@/components/games-map/MapFilters'
import { weekdayDate, whenKey } from '@/components/games-map/time'
import { fromGame, fromOpenMatch } from '@/components/match/data'
import { MatchCard } from '@/components/match/MatchCard'
import {
  boxAround,
  closingSoon,
  dateStrip,
  dayDate,
  fetchBox,
  listFacts,
  pinFor,
  vnDayKey,
  type MapBox,
  type MapListItem,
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

/** "Create game" opens a game individual players join (ADR 0053), the web's create flow. */
const CREATE_HREF = '/games/new'

const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

/** The box twice as wide and tall (a zoom-out by one step on a map that cannot zoom). */
const zoomedOut = (b: MapBox): MapBox => {
  const h = (b.maxLat - b.minLat) / 2
  const w = (b.maxLng - b.minLng) / 2
  return { minLat: b.minLat - h, minLng: b.minLng - w, maxLat: b.maxLat + h, maxLng: b.maxLng + w }
}

type LegendItem = { key: string; label: string; mark: ReactNode }

/**
 * What the pins' marks mean, only the ones on the map now (the pins' labels say it too). It sits
 * in the filters sheet, with the list's notes.
 */
function MapLegend({ label, items }: { label: string; items: (LegendItem | false)[] }) {
  const shown = items.filter((i): i is LegendItem => i !== false)
  if (shown.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{label}</h3>
      <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
        {shown.map((i) => (
          <li key={i.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="inline-flex">
              {i.mark}
            </span>
            {i.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

/**
 * Find a game (ADR 0055): open games on a map, with the list of match cards beside it (below
 * it in a sheet on phones). Team matches and games individual players join (ADR 0053) are on
 * the same pins and in the same list, soonest first; a game's card is its ticket. The URL holds the view and the filters, so a view can be shared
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
  const days = new Map<string, MapListItem[]>()
  for (const item of data.items) {
    const day = vnDayKey(new Date(listFacts(item).startsAt))
    days.set(day, [...(days.get(day) ?? []), item])
  }
  const status = (venueId: string | null) => (venueId ? (data.venues[venueId] ?? null) : null)
  const card = (item: MapListItem, withStatus: boolean) =>
    item.kind === 'match'
      ? fromOpenMatch(item.match, withStatus ? status(item.match.post.venue.venueId) : null)
      : fromGame(item.game.game, withStatus ? status(item.game.game.venue.venueId) : null)
  const dayTitle = (items: MapListItem[]) => {
    const start = listFacts(items[0]!).startsAt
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
      legend={
        <MapLegend
          label={t('legend.label')}
          items={[
            data.pins.some((p) => p.games > 0) && {
              key: 'ticket',
              label: t('legend.perPlayer'),
              mark: (
                <span className="grid size-5 place-items-center rounded bg-night-raised text-night-muted">
                  <Icon name="confirmation_number" className="size-3.5" />
                </span>
              ),
            },
            data.pins.some((p) => p.fitsLevel) && {
              key: 'fits',
              label: t('legend.fits'),
              mark: (
                <span className="size-4 rounded bg-night-raised ring-2 ring-inset ring-signal" />
              ),
            },
            data.pins.some((p) => closingSoon(p.next, now)) && {
              key: 'closing',
              label: t('legend.closing'),
              mark: <span className="size-4 rounded-full ring-2 ring-inset ring-glow-warn" />,
            },
          ]}
        />
      }
    >
      {[...days].map(([day, items]) => (
        <GameDayGroup
          key={day}
          title={dayTitle(items)}
          locations={items.map((i) => listFacts(i).venue.location)}
        >
          {items.map((item) => {
            const { id, venue } = listFacts(item)
            const pin = pinFor(data.pins, venue)
            return (
              <GameListItem key={id} pinKey={pin?.key ?? null} location={venue.location}>
                <MatchCard d={card(item, true)} now={now} />
              </GameListItem>
            )
          })}
        </GameDayGroup>
      ))}
      {data.elsewhere.length > 0 && (
        <GameDayGroup title={t('elsewhere')} locations={data.elsewhere.map(() => null)}>
          {data.elsewhere.map((item) => (
            <GameListItem key={listFacts(item).id} pinKey={null} location={null}>
              <MatchCard d={card(item, false)} now={now} />
            </GameListItem>
          ))}
        </GameDayGroup>
      )}
    </GamesMapShell>
  )
}
