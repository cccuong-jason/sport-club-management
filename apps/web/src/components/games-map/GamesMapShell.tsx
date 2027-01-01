'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react'
import {
  boxCentre,
  boxContains,
  inBox,
  tooWide,
  type LatLng,
  type MapBox,
  type PlacePick,
} from '@/lib/map-box'
import { useLookAgain } from '@/hooks/use-look-again'
import type { MapPin } from '@/lib/games-map'
import type { DeckGame, SportCount } from '@/lib/games-deck'
import { clsx as cn } from 'clsx'
import { BottomSheet, HEAD_PX, sheetStops, type Snap } from './BottomSheet'
import type { Opened } from './Deck'
import type { MapCanvasProps, MapHandle, MapMove } from './MapCanvas'
import type { ChosenArea } from './AreaPicker'
import type { MapSearchHandle } from './MapSearch'
import type { Way } from './TripPanel'

/*
 * The map-first Games page (ADR 0055), client side. The URL holds the state (box, sport, day);
 * changing it is a soft navigation, so the server renders the pins and the match cards again
 * while this component, and the map in it, stay mounted. The list is the primary path: it is
 * server-rendered and complete without the map; the map is lazy and optional.
 */

// Client only, after hydration: React.lazy behind `layout !== null` (next/dynamic's loader would
// add ~1 KB to the page's first load).
const MapCanvas = lazy(() =>
  import('./MapCanvas').catch(() => ({
    // Offline or a failed deploy swap: the list still works; say the map is unavailable.
    default: function MapChunkFailed({ onFailed }: MapCanvasProps) {
      useEffect(onFailed, [onFailed])
      return <></>
    },
  })),
)

// What the page needs on arrival is one chunk, "deck": each more is an entry in the runtime that every
// page of the site ships.
// Everything a tap opens is one chunk: each chunk is an entry in the runtime every page ships.
// Choosing an area, and the way to a pitch (ADR 0067): each loads when it is asked for.
const AreaPicker = lazy(() => import(/* webpackChunkName: "asked" */ './AreaPicker'))
const TripPanel = lazy(() => import(/* webpackChunkName: "asked" */ './TripPanel'))
const MapLocationNote = lazy(() => import(/* webpackChunkName: "deck" */ './MapStatus'))
const MapStatusLine = lazy(() =>
  import(/* webpackChunkName: "deck" */ './MapStatus').then((m) => ({ default: m.MapStatusLine })),
)
// The search box rides on the map and is not in the first load either. Its frame is drawn at once (the same size), so nothing moves when it arrives.
const MapSearch = lazy(() => import(/* webpackChunkName: "deck" */ './MapSearch'))
const searchFrame = (
  <div className="h-[3.25rem] min-w-0 flex-1 rounded-lg bg-surface shadow-float" />
)
/** Beside a lazy part: says when that part has hydrated. */
function Hydrated({ then }: { then: () => void }) {
  useEffect(then, [then])
  return null
}

// The filter row and the list are rendered on the server, so the page is whole before these
// chunks arrive; their code still stays out of the first load.
const SportDock = lazy(() => import(/* webpackChunkName: "deck" */ './SportDock'))
// Asking for the location, and where distances are measured from (ADR 0062).
const Here = lazy(() => import(/* webpackChunkName: "deck" */ '@/components/location/Here'))
const Deck = lazy(() => import(/* webpackChunkName: "deck" */ './Deck'))
const ListHeader = lazy(() =>
  import(/* webpackChunkName: "deck" */ './ListHeader').then((m) => ({ default: m.ListHeader })),
)

/**
 * `for`: a captain's view, both kinds, per person or their team's (lib/server/games-map);
 * null for anyone else (games per person, no switch).
 */
type GamesFor = 'all' | 'me' | 'team'
type Filters = {
  sport: string | null
  day: string | null
  for: GamesFor | null
  /** From the landing or what they said suits them; the filters' sheet drops it. */
  level?: number | null
  /** The chosen area's GSO code (ADR 0067); a box takes its place. */
  area?: string | null
}

const NO_PINS: MapPin[] = []

const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

export function GamesMapShell({
  title,
  pins,
  tally,
  capped,
  games,
  until,
  apart,
  trip: asked,
  shareToken,
  area,
  areaHead,
  areaAfter,
  loadedBox,
  viewBox,
  filters,
  activeFilters,
  sports,
  days,
  filtersSheet,
  nowIso,
  maxBoxDeg,
  create,
  empty,
  plainList,
}: {
  /** The page's h1. */
  title: string
  pins: MapPin[]
  /** Games per sport at every place, whatever the sport filter: the filter row's counts. */
  tally: { at: LatLng; sports: SportCount[] }[]
  /** The map stopped at its limit of places: counts are "at least". */
  capped: boolean
  /** The soonest games in the loaded box, and up to when that is all of them (null: all). */
  games: DeckGame[]
  until: string | null
  /** Games with no position, listed apart (never filtered by the map). */
  apart: DeckGame[]
  /** The game a link asks the way to, and its token when it is not listed. */
  trip: DeckGame | null
  shareToken?: string
  /** The chosen area, or null while the map shows a box. */
  area: ChosenArea | null
  /** Its shape and name; its neighbours. */
  areaHead: ReactNode
  areaAfter: ReactNode
  /** The box the server searched (the view and a margin). */
  loadedBox: MapBox
  /** The box the map opens on (the URL's). */
  viewBox: MapBox
  filters: Filters
  /** How many filters are on that only the filters' sheet shows. */
  activeFilters: number
  /** The sport filter's links, for SportDock. */
  sports: { id: string | null; href: string; label: string }[]
  /** Server-rendered filter links (`a[data-nav]`): the days, and the sheet with every filter. */
  days: ReactNode
  filtersSheet: ReactNode
  nowIso: string
  maxBoxDeg: number
  /** The "create game" link (server-rendered), in the list header. */
  create: ReactNode
  /** Shown when no game is in view (components/layout/EmptyState). */
  empty: ReactNode
  /** The list for a browser without JavaScript. */
  plainList: ReactNode
}) {
  const t = useTranslations('GamesMap')
  const router = useRouter()
  const pathname = usePathname()
  const now = useMemo(() => new Date(nowIso), [nowIso])
  const [pending, startTransition] = useTransition()
  useLookAgain(pending)

  const mapApi = useRef<MapHandle>(null)
  const search = useRef<MapSearchHandle>(null)
  const [picking, setPicking] = useState(false)
  // The way to a pitch, over everything else; the game the cards show is what it leads to.
  const [trip, setTrip] = useState(asked)
  const [way, setWay] = useState<Way | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  // The page's chrome above the map (top bar, sub-tabs), measured: the map fills the rest of
  // the screen, so the sheet is never below the fold.
  const [chromeTop, setChromeTop] = useState<number | null>(null)
  // The search field and the chips over the map, measured: the camera keeps pins below them.
  const band = useRef<HTMLDivElement>(null)
  const [bandPx, setBandPx] = useState(0)
  const [view, setView] = useState<MapBox | null>(null)
  const viewRef = useRef<MapBox | null>(null)
  // The game asked for in the list or on the map, its place, and what the list held then: the map flies
  // there, and the list stays as it was until the player moves the map.
  const [open, setOpen] = useState<{
    what: Opened
    key: string | null
    view: MapBox | null
  } | null>(null)
  // The view before that: what a filter change searches.
  const viewBefore = useRef<MapBox | null>(null)
  const close = useCallback(() => {
    viewBefore.current = null
    setOpen(null)
  }, [])
  const [me, setMe] = useState<LatLng | null>(null)
  const [loc, setLoc] = useState<'idle' | 'locating' | 'denied' | 'unavailable'>('idle')
  const [mapFailed, setMapFailed] = useState(false)
  // null until mounted: the map and the layout choice wait for the browser.
  const [layout, setLayout] = useState<'desktop' | 'phone' | null>(null)
  const desktop = layout === 'desktop'
  const [snap, setSnap] = useState<Snap>('half')
  const [sheetPx, setSheetPx] = useState(() => sheetStops(0).half)
  /**
   * After a search or "near me" the next map stop searches by itself. So does the first one:
   * the map fits the URL's box to its own shape, which can show more than the server loaded.
   */
  const autoSearch = useRef(!area)
  /** A place picked before the map was ready. */
  const pendingPick = useRef<PlacePick | null>(null)

  // The sports, the header and the list are drawn by the server and hydrate when their chunks
  // arrive. A change of state here before that would blank them, so the first measure (which
  // also starts the map) waits for all three.
  const toHydrate = useRef(3)
  const measure = useRef<() => void>(undefined)
  const hydrated = useCallback(() => {
    if (toHydrate.current > 0 && --toHydrate.current === 0) measure.current?.()
  }, [])
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => {
      setLayout(mq.matches ? 'desktop' : 'phone')
      if (frame.current) setChromeTop(frame.current.getBoundingClientRect().top + window.scrollY)
      if (band.current) setBandPx(band.current.offsetTop + band.current.offsetHeight)
    }
    measure.current = on
    if (toHydrate.current === 0) on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  // The filters the player last asked for. While a navigation is pending the props still hold
  // the previous ones, so a second change (say, the map's own search) builds on these instead.
  const code = area?.code
  const wanted = useRef<Filters>({ ...filters, area: code })
  useEffect(() => {
    const { sport, day, for: who, level } = filters
    wanted.current = { sport, day, for: who, level, area: code }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by value: the object is new on every render
  }, [filters.sport, filters.day, filters.for, filters.level, code])

  // Another list: it is read from its start.
  useEffect(() => {
    document.getElementById('games-list-list')?.scrollTo({ top: 0, behavior: 'instant' })
  }, [filters.sport, filters.day, filters.for, filters.level, code])

  // Another area: the keyboard goes to its name.
  const city = area?.kind === 'province'
  const last = useRef(code)
  useEffect(() => {
    setSnap('half')
    if (code && last.current !== code)
      document.getElementById('area-name')?.focus({ preventScroll: true })
    last.current = code
  }, [code])

  const go = useCallback(
    ({ box, ...next }: Partial<Filters> & { box?: MapBox }) => {
      const f: Filters = { ...wanted.current, ...next }
      // Another view leaves the area.
      if (box) f.area = undefined
      wanted.current = f
      // The map's own first search never replaces an area the player chose meanwhile.
      if (next.area) autoSearch.current = false
      const q = new URLSearchParams(f.level ? { level: `${f.level}` } : {})
      if (f.area) q.set('area', f.area)
      else q.set('box', boxParam(box ?? viewBefore.current ?? viewRef.current ?? viewBox))
      if (f.sport) q.set('sport', f.sport)
      if (f.day) q.set('day', f.day)
      if (f.for === 'me' || f.for === 'team') q.set('for', f.for)
      close()
      // Another area is another page: Back undoes it. A filter or a moved map is not.
      const to = `${pathname}?${q}`
      startTransition(() => router[next.area ? 'push' : 'replace'](to, { scroll: false }))
    },
    [viewBox, pathname, router, close],
  )

  // Filter links are plain links from the server; keep the current view when following one.
  const onNavClick = (e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
    const target = e.target as HTMLElement
    if (target.closest('[data-picker]')) return setPicking(true)
    const a = target.closest<HTMLAnchorElement>('a[data-nav]')
    if (!a) return
    e.preventDefault()
    // Answered: the filters' sheet goes.
    a.closest<HTMLElement>('[popover]')?.hidePopover()
    // A link changes one filter (its data-nav); the other may have changed since it rendered.
    const params = new URL(a.href).searchParams
    const field = a.dataset.nav as 'day' | 'sport' | 'area' | 'for' | 'level' | 'all'
    if (field === 'all') return go({ sport: null, day: null, for: null, level: null })
    const value = params.get(field)
    go({ [field]: field === 'level' ? Number(value) : value })
  }

  const onMove = useCallback(
    (m: MapMove) => {
      viewRef.current = m.view
      setView(m.view)
      const pick = pendingPick.current
      if (pick && mapApi.current) {
        pendingPick.current = null
        autoSearch.current = false
        mapApi.current.flyTo(pick.centre, pick.zoom)
        return
      }
      // Looking around by hand: the list follows the map again.
      if (m.byUser) close()
      const auto = autoSearch.current
      autoSearch.current = false
      if (
        auto &&
        !m.byUser &&
        !trip &&
        !tooWide(m.view, maxBoxDeg) &&
        (code || !boxContains(loadedBox, m.view))
      ) {
        go({ box: m.view })
      }
    },
    [go, close, loadedBox, maxBoxDeg, code, trip],
  )

  const fly = (p: PlacePick) => {
    close()
    if (mapApi.current) {
      autoSearch.current = true
      mapApi.current.flyTo(p.centre, p.zoom)
    } else {
      // The map is still loading (or unavailable): search there now, and move the map there
      // once it is up (it was created on the old box).
      pendingPick.current = p
      go({ box: p.box })
    }
  }

  // Location: only when the player asks, rounded on the client (MapStatus, locate).
  const onLocated = (at: LatLng | null, pick: PlacePick) => {
    if (at) setMe(at)
    setLoc('idle')
    fly(pick)
  }
  const locate = () => {
    setLoc('locating')
    void import('./locate').then(
      (m) =>
        m.locate(onLocated, (why) => {
          setLoc(why)
          search.current?.openPicker()
        }),
      () => setLoc('unavailable'),
    )
  }

  // What is in view: the list shows only that while the view is inside the loaded box.
  // An area's list is whole wherever the map looks.
  const inside = !area && view && boxContains(loadedBox, view) ? view : null
  const filterView = open ? open.view : inside
  const pinsInView = filterView ? pins.filter((p) => inBox(filterView, p.location)) : pins
  const inView = pinsInView.reduce((n, p) => n + p.count, 0)
  const wide = !area && view !== null && tooWide(view, maxBoxDeg)
  // Away from the area altogether, the way on is to search here.
  const stale =
    view !== null &&
    !tooWide(view, maxBoxDeg) &&
    (area ? !inBox(loadedBox, boxCentre(view)) : !boxContains(loadedBox, view))

  // The map looks where the list does: at the opened game's place.
  const chosen = (open?.key && pins.find((p) => p.key === open.key)) || null
  const openGame = (what: Opened, key: string | null, to: Snap) => {
    if (!open) viewBefore.current = viewRef.current
    setOpen({ what, key, view: filterView })
    setSnap(to)
  }
  // On a phone a place keeps the map over the sheet; a game of the list takes the room.
  const openPlace = (key: string) => openGame({ key }, key, 'half')
  const fromList = (game: string, key: string | null) => openGame({ game }, key, 'full')

  // Nothing at all: on a phone the sheet stands higher, with the way out. Games without a place on the map are
  // games: then the list begins with them, and nothing says that there are none.
  const onlyApart = inView === 0 && apart.length > 0
  const none = inView === 0 && !pending && !onlyApart
  const header = area ? (
    <>
      <h1 className="sr-only">{title}</h1>
      {areaHead}
      <Hydrated then={hydrated} />
    </>
  ) : (
    <Suspense fallback={<h1 className="deck-title">{title}</h1>}>
      <h1 className="sr-only">{title}</h1>
      <ListHeader
        count={inView}
        apart={apart.length}
        silent={none}
        atLeast={capped}
        view={filterView ?? viewBox}
        active={activeFilters}
        create={create}
      />
      <Hydrated then={hydrated} />
    </Suspense>
  )

  const query = {
    box: boxParam(loadedBox),
    area: code ?? null,
    sport: filters.sport,
    day: filters.day,
    for: filters.for,
    level: filters.level,
  }

  const headPx = !area ? HEAD_PX : city ? 160 : 96
  const phone = layout === 'phone'
  // A high sheet lies over the sports: they cannot be reached under it.
  const tall = !phone ? 0 : none ? 0.74 : open ? 0.62 : 0
  const under = phone && (snap === 'full' || (tall > 0 && snap === 'half'))
  const chromeBottom = desktop ? 16 : Math.min(sheetPx, 460) + 12
  // Rows only in a half-open sheet; pulled up, or beside the map, the first game is open.
  const first = layout === null ? ('wide' as const) : desktop || snap === 'full'
  const list = { query, first, opened: open?.what ?? null, onOpen: fromList, onTrip: setTrip }

  return (
    <div
      ref={frame}
      onClickCapture={onNavClick}
      className="bleed games-map"
      style={{
        ['--map-attrib-bottom' as string]: `${chromeBottom}px`,
        ['--sheet' as string]: `${desktop ? 0 : sheetPx}px`,
        ...(chromeTop !== null && { height: `calc(100dvh - ${chromeTop}px - var(--lower-bar))` }),
      }}
    >
      <div className="games-map-main" data-trip={trip ? '' : undefined}>
        <div className="games-map-frame" aria-label={t('mapLabel')} role="region">
          {layout === null ? null : mapFailed ? (
            <p className="absolute inset-x-4 top-24 rounded-lg bg-surface p-4 text-sm">
              {t('mapUnavailable')}
            </p>
          ) : (
            <Suspense fallback={null}>
              <MapCanvas
                handleRef={mapApi}
                initialBox={viewBox}
                area={area}
                trip={trip}
                way={way}
                pins={trip ? NO_PINS : pins}
                me={me}
                selectedKey={chosen?.key ?? null}
                lookAt={chosen ? [chosen] : NO_PINS}
                phone={!desktop}
                // Half a marker over the lower edge, or over the half-open sheet.
                paddingBottom={desktop ? 56 : sheetStops(9999, headPx).half + 40}
                // Half a marker is above its place; phones keep a strip for the status.
                paddingTop={bandPx + 64}
                covered={desktop ? 0 : sheetPx}
                now={now}
                onMove={onMove}
                onSelect={openPlace}
                onFailed={() => setMapFailed(true)}
                controlsBottom={chromeBottom}
                onLocate={locate}
                onWhole={() => {
                  close()
                  autoSearch.current = !area
                  mapApi.current?.fitHome()
                }}
              />
            </Suspense>
          )}

          <div data-map-search className="map-search">
            <div ref={band}>
              <div className="pointer-events-auto flex">
                <Suspense fallback={searchFrame}>
                  <MapSearch
                    handleRef={search}
                    mapView={() => viewRef.current ?? viewBox}
                    area={area}
                    onArea={(area) => go({ area })}
                    onBox={(box) => go({ box })}
                    onPicker={() => setPicking(true)}
                    onPick={fly}
                    onNearMe={locate}
                    locating={loc === 'locating'}
                  />
                </Suspense>
              </div>
            </div>
            <Suspense fallback={null}>
              {layout !== null && !under && (
                <div className="map-status">
                  <MapStatusLine
                    pending={pending}
                    wide={wide}
                    // At an opened game the map went there itself: nothing to search again.
                    stale={stale && !open}
                    inView={inView}
                    onSearchArea={() => view && go({ box: view })}
                  />
                </div>
              )}
              <MapLocationNote loc={loc} located={me !== null} onLocated={onLocated} />
            </Suspense>
          </div>

          <Suspense fallback={<div className="sport-dock" />}>
            <SportDock
              sports={sports}
              current={filters.sport}
              tally={tally}
              // While a game is open the map is at street level: count the view it was opened from.
              view={filterView}
              atLeast={capped}
              inert={under}
            />
            <Hydrated then={hydrated} />
          </Suspense>
        </div>

        <BottomSheet
          id="games-list"
          snap={snap}
          onSnap={setSnap}
          desktop={layout !== 'phone'}
          tall={tall}
          headPx={headPx}
          label={t('listLabel')}
          header={header}
          onVisibleChange={layout ? setSheetPx : undefined}
        >
          {days}
          {none ? empty : null}
          <div className={cn('transition-opacity duration-fast', pending && 'opacity-60')}>
            <Suspense fallback={null}>
              <Deck {...list} games={games} until={until} pins={pins} view={filterView} />
              {apart.length > 0 && (
                <section aria-labelledby="games-apart" className={onlyApart ? undefined : 'mt-5'}>
                  {/* Alone, the header over the list says it. */}
                  <h3 id="games-apart" className={onlyApart ? 'sr-only' : 'deck-title'}>
                    {t('elsewhere')}
                  </h3>
                  <Deck
                    {...list}
                    first={false}
                    games={apart}
                    until={null}
                    pins={NO_PINS}
                    view={null}
                  />
                </section>
              )}
              <Hydrated then={hydrated} />
            </Suspense>
            {capped && <p className="deck-hint">{t('deck.capped', { count: pins.length })}</p>}
          </div>
          {areaAfter}
          {layout !== null && (
            <Suspense>
              <Here ask={!area && !trip} />
            </Suspense>
          )}
          {plainList}
        </BottomSheet>
        {trip && layout && (
          <Suspense fallback={null}>
            <TripPanel
              game={trip}
              shareToken={shareToken}
              area={area}
              onWay={setWay}
              onPicker={() => setPicking(true)}
              onBack={() => {
                setTrip(null)
                setWay(null)
              }}
            />
          </Suspense>
        )}
      </div>
      {filtersSheet}
      {picking && (
        <Suspense fallback={null}>
          <AreaPicker area={area} query={query} onClose={() => setPicking(false)} />
        </Suspense>
      )}
    </div>
  )
}
