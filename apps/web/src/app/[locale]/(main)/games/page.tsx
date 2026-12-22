import { DISCOVERY_LIMITS } from '@scm/contract'
import { Check } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import { GamesMapShell } from '@/components/games-map/GamesMapShell'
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
  INITIAL_ASPECT,
  INITIAL_HALF_DEG,
  STRIP_DAYS,
  initialMapView,
  loadGamesMap,
  loadSportIds,
  parseBoxParam,
  parseFilters,
  type GamesFor,
} from '@/lib/server/games-map'
import { captainOf } from '@/lib/server/games'
import { requireSession } from '@/lib/server/session'
import { Link } from '@/i18n/routing'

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
      <h3 className="caps text-sm text-muted-foreground">{label}</h3>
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

/**
 * Whose games the list and the pins show, for a viewer who runs a team: theirs (games to join)
 * or their team's (match posts between teams). Links: they work without JavaScript, and the map
 * island keeps its view when one is followed (`data-nav="for"`).
 */
function WhoSwitch({
  label,
  current,
  links,
}: {
  label: string
  current: GamesFor
  links: readonly (readonly [GamesFor, { href: string; label: string }])[]
}) {
  return (
    <nav aria-label={label} className="mb-3">
      <ul className="flex gap-1">
        {links.map(([key, link]) => (
          <li key={key}>
            <a
              href={link.href}
              data-nav="for"
              aria-current={current === key ? 'page' : undefined}
              className="chip"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/**
 * A day of the list, its heading kept in view while its games scroll. Plain markup: the map
 * keeps the rows in step with its view once it is up (games-map/list-sync.ts).
 */
const DayGroup = ({ heading, children }: { heading: string; children: ReactNode }) => (
  <section data-day className="mt-4 first:mt-0">
    <h3 className="caps sticky top-0 z-[1] -mx-1 mb-2 bg-background px-1 py-1 text-sm text-muted-foreground">
      {heading}
    </h3>
    <ul className="flex flex-col gap-3">{children}</ul>
  </section>
)

/** One game in the list: its place's pin and position, for the map (list-sync.ts). */
const Row = ({
  pinKey,
  at,
  children,
}: {
  pinKey: string | null
  at: { lat: number; lng: number } | null
  children: ReactNode
}) => (
  <li
    data-row
    data-pin-key={pinKey ?? undefined}
    data-at={at ? `${at.lat},${at.lng}` : undefined}
    className="scroll-mt-4 transition-shadow duration-fast"
  >
    {children}
  </li>
)

export async function generateMetadata() {
  const t = await getTranslations('Games')
  return { title: t('title') }
}

/**
 * Find a game (ADR 0055): open games on a map, with the list of match cards beside it (below
 * it in a sheet on phones). Everyone sees the games individual players join (ADR 0053); only a
 * viewer who runs a team sees the match posts between teams (owner rule from card v4), both
 * kinds by default, with "All / Per person / Team" to narrow (`for=me`, `for=team`). The URL holds the view and the filters, so a
 * view can be shared and the list works without JavaScript; the map island only changes the URL.
 */
export default async function OpenGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ box?: string; sport?: string; day?: string; for?: string }>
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
  const filters = parseFilters(params, sports, now, captainOf(session) !== null)
  const view =
    parseBoxParam(params.box) ??
    boxAround((await initialMapView(session)).centre, INITIAL_HALF_DEG, INITIAL_ASPECT)
  const box = fetchBox(view, DISCOVERY_LIMITS.matchMaxBoxDeg)
  const data = await loadGamesMap(session, box, filters)

  // Filter links; the map island swaps in its current view when one is followed.
  const href = (next: {
    sport?: string | null
    day?: string | null
    for?: GamesFor
    box?: MapBox
  }) => {
    const f = { ...filters, ...next }
    const q = new URLSearchParams({ box: boxParam(next.box ?? view) })
    if (f.sport) q.set('sport', f.sport)
    if (f.day) q.set('day', f.day)
    if (f.for === 'me' || f.for === 'team') q.set('for', f.for)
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
  const hosting = new Set(data.hosting)
  const status = (venueId: string | null) => (venueId ? (data.venues[venueId] ?? null) : null)
  const card = (item: MapListItem, withStatus: boolean) =>
    item.kind === 'match'
      ? fromOpenMatch(item.match, withStatus ? status(item.match.post.venue.venueId) : null)
      : fromGame(item.game.game, {
          venueStatus: withStatus ? status(item.game.game.venue.venueId) : null,
          level: data.level,
          myPlace: data.myPlaces[item.game.game.id] ?? null,
        })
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
      create={
        <Link href={CREATE_HREF} className="btn btn-primary px-3">
          {t('create')}
        </Link>
      }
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
                <span className="grid size-5 place-items-center bg-foreground text-background">
                  <Icon name="confirmation_number" className="size-3.5" />
                </span>
              ),
            },
            data.pins.some((p) => p.fitsLevel) && {
              key: 'fits',
              label: t('legend.fits'),
              mark: (
                <span className="grid size-4 place-items-center bg-success text-success-foreground">
                  <Check className="size-3" strokeWidth={3} />
                </span>
              ),
            },
            data.pins.some((p) => closingSoon(p.next, now)) && {
              key: 'closing',
              label: t('legend.closing'),
              mark: <span className="size-2.5 bg-warning" />,
            },
          ]}
        />
      }
    >
      {filters.for && (
        <WhoSwitch
          label={tGames('filters.who')}
          current={filters.for}
          links={[
            ['all', { href: href({ for: 'all' }), label: tGames('filters.forAll') }],
            ['me', { href: href({ for: 'me' }), label: tGames('filters.forMe') }],
            ['team', { href: href({ for: 'team' }), label: tGames('filters.forTeam') }],
          ]}
        />
      )}
      {[...days].map(([day, items]) => (
        <DayGroup key={day} heading={dayTitle(items)}>
          {items.map((item) => {
            const { id, venue } = listFacts(item)
            const pin = pinFor(data.pins, venue)
            return (
              <Row key={id} pinKey={pin?.key ?? null} at={venue.location}>
                <MatchCard
                  d={card(item, true)}
                  now={now}
                  captain={data.captain}
                  withAction={!hosting.has(id)}
                />
              </Row>
            )
          })}
        </DayGroup>
      ))}
      {data.elsewhere.length > 0 && (
        <DayGroup heading={t('elsewhere')}>
          {data.elsewhere.map((item) => (
            <Row key={listFacts(item).id} pinKey={null} at={null}>
              <MatchCard
                d={card(item, false)}
                now={now}
                captain={data.captain}
                withAction={!hosting.has(listFacts(item).id)}
              />
            </Row>
          ))}
        </DayGroup>
      )}
    </GamesMapShell>
  )
}
