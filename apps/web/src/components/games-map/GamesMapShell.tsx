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
import { BottomSheet, PEEK_PX, peekHeight, type Snap } from './BottomSheet'
import type { Browse } from './Deck'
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
const PeekCard = lazy(() => import(/* webpackChunkName: "deck" */ './PeekCard'))
// Everything a tap opens is one chunk: each chunk is an entry in the runtime every page ships.
const FiltersSheet = lazy(() => import(/* webpackChunkName: "asked" */ './FiltersSheet'))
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
const SportRow = lazy(() => import(/* webpackChunkName: "deck" */ './SportRow'))
// Asking for the location, and where distances are measured from (ADR 0062).
const Here = lazy(() => import(/* webpackChunkName: "deck" */ '@/components/location/Here'))
const Deck = lazy(() => import(/* webpackChunkName: "deck" */ './Deck'))
const PlaceHeader = lazy(() =>
  import(/* webpackChunkName: "deck" */ './ListHeader').then((m) => ({ default: m.PlaceHeader })),
)
const AreaHeader = lazy(() =>
  import(/* webpackChunkName: "deck" */ './ListHeader').then((m) => ({ default: m.AreaHeader })),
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
  /** From the landing; only a link of the server's drops it. */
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
  areaGames,
  areaRows,
  areaAfter,
  loadedBox,
  viewBox,
  filters,
  sports,
  dayFilter,
  days,
  nowIso,
  maxBoxDeg,
  create,
  unplaced,
  more,
  empty,
  who,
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
  /** Its shape and name; its games as rows (`areaRows`: they stand for the stack); its neighbours. */
  areaHead: ReactNode
  areaGames: ReactNode
  areaRows: boolean
  areaAfter: ReactNode
  /** The box the server searched (the view and a margin). */
  loadedBox: MapBox
  /** The box the map opens on (the URL's). */
  viewBox: MapBox
  filters: Filters
  /** The sport filter's links, for SportRow. */
  sports: { id: string | null; href: string; label: string }[]
  /** Server-rendered filter links (`a[data-nav]`), see MapFilters. */
  dayFilter: ReactNode
  /** The date strip's days, for the phone's day picker. */
  days: { key: string; label: string }[]
  nowIso: string
  maxBoxDeg: number
  /** The "create game" link (server-rendered), in the list header (phones) and on the map. */
  create: ReactNode
  unplaced: number
  more: boolean
  /** Shown when no game is in view (see MapFilters' EmptyArea). */
  empty: ReactNode
  /** "All / Per person / Team", for a captain (server-rendered links). */
  who: ReactNode
  /** The list for a browser without JavaScript. */
  plainList: ReactNode
}) {
  const t = useTranslations('GamesMap')
  const tLead = useTranslations('Lead.games')
  const router = useRouter()
  const pathname = usePathname()
  const now = useMemo(() => new Date(nowIso), [nowIso])
  const [pending, startTransition] = useTransition()
  useLookAgain(pending)

  const mapApi = useRef<MapHandle>(null)
  const search = useRef<MapSearchHandle>(null)
  const filtersRef = useRef<HTMLDialogElement>(null)
  const [filtersUsed, setFiltersUsed] = useState(false)
  const [picking, setPicking] = useState(false)
  // The way to a pitch, over everything else; the game the cards show is what it leads to.
  const [trip, setTrip] = useState(asked)
  const [way, setWay] = useState<Way | null>(null)
  const shown = useRef<DeckGame | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  // The page's chrome above the map (top bar, sub-tabs), measured: the map fills the rest of
  // the screen, so the sheet's peek is never below the fold.
  const [chromeTop, setChromeTop] = useState<number | null>(null)
  // The search field and the chips over the map, measured: the camera keeps pins below them.
  const band = useRef<HTMLDivElement>(null)
  const [bandPx, setBandPx] = useState(0)
  const [view, setView] = useState<MapBox | null>(null)
  const viewRef = useRef<MapBox | null>(null)
  // Browsing one game at a time: at a place, or a sport in the view it was opened from.
  const [open, setOpen] = useState<
    | { kind: 'place'; key: string; game?: string }
    | { kind: 'sport'; sport: string; apart: boolean; view: MapBox | null }
    | null
  >(null)
  // The place of the game chosen on the rail or the cards.
  const [chosenKey, setChosen] = useState<string | null>(null)
  // The view before browsing: what "Back" returns to and what a filter change searches.
  const viewBefore = useRef<MapBox | null>(null)
  const stopBrowsing = useCallback(() => {
    viewBefore.current = null
    setOpen(null)
    setChosen(null)
  }, [])
  const [me, setMe] = useState<LatLng | null>(null)
  const [loc, setLoc] = useState<'idle' | 'locating' | 'denied' | 'unavailable'>('idle')
  const [mapFailed, setMapFailed] = useState(false)
  // null until mounted: the map and the layout choice wait for the browser.
  const [layout, setLayout] = useState<'desktop' | 'phone' | null>(null)
  const desktop = layout === 'desktop'
  const [snap, setSnap] = useState<Snap>('peek')
  const [sheetPx, setSheetPx] = useState(PEEK_PX)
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
    wanted.current = { sport: filters.sport, day: filters.day, for: filters.for, area: code }
  }, [filters.sport, filters.day, filters.for, code])

  // Another area: a city shows itself first, a ward its games too; the keyboard goes to its name.
  const city = area?.kind === 'province'
  const last = useRef(code)
  useEffect(() => {
    setSnap(code && !city ? 'half' : 'peek')
    if (code && last.current !== code)
      document.getElementById('area-name')?.focus({ preventScroll: true })
    last.current = code
  }, [code, city])

  const go = useCallback(
    ({ box, ...next }: Partial<Filters> & { box?: MapBox }) => {
      const f: Filters = { ...wanted.current, ...next }
      // Another view leaves the area.
      if (box) f.area = undefined
      wanted.current = f
      // The map's own first search never replaces an area the player chose meanwhile.
      if (next.area) autoSearch.current = false
      const q = new URLSearchParams(filters.level ? { level: `${filters.level}` } : {})
      if (f.area) q.set('area', f.area)
      else q.set('box', boxParam(box ?? viewBefore.current ?? viewRef.current ?? viewBox))
      if (f.sport) q.set('sport', f.sport)
      if (f.day) q.set('day', f.day)
      if (f.for === 'me' || f.for === 'team') q.set('for', f.for)
      stopBrowsing()
      // Another area is another page: Back undoes it. A filter or a moved map is not.
      const to = `${pathname}?${q}`
      startTransition(() => router[next.area ? 'push' : 'replace'](to, { scroll: false }))
    },
    [viewBox, pathname, router, stopBrowsing, filters.level],
  )

  // Filter links are plain links from the server; keep the current view when following one.
  const onNavClick = (e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
    const target = e.target as HTMLElement
    if (target.closest('[data-map-zoom-out]')) {
      e.preventDefault()
      autoSearch.current = true
      mapApi.current?.zoomBy(-2)
      return
    }
    if (target.closest('[data-picker]')) return setPicking(true)
    if (target.closest('[data-filters]')) return openFilters()
    const row = target.closest<HTMLElement>('[data-place]')?.dataset
    if (row) {
      e.preventDefault()
      return startBrowsing({ kind: 'place', key: row.place!, game: row.game })
    }
    const a = target.closest<HTMLAnchorElement>('a[data-nav]')
    if (!a) return
    e.preventDefault()
    // A link changes one filter (its data-nav); the other may have changed since it rendered.
    const params = new URL(a.href).searchParams
    const field = a.dataset.nav as 'day' | 'sport' | 'area' | 'for'
    go({ [field]: params.get(field) })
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
    [go, loadedBox, maxBoxDeg, code, trip],
  )

  const fly = (p: PlacePick) => {
    stopBrowsing()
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
  const filterView = !area && view && boxContains(loadedBox, view) ? view : null
  const pinsInView = filterView ? pins.filter((p) => inBox(filterView, p.location)) : pins
  const inView = pinsInView.reduce((n, p) => n + p.count, 0)
  const free = pinsInView.reduce((n, p) => n + p.free, 0)
  const wide = !area && view !== null && tooWide(view, maxBoxDeg)
  // Away from the area altogether, the way on is to search here.
  const stale =
    view !== null &&
    !tooWide(view, maxBoxDeg) &&
    (area ? !inBox(loadedBox, boxCentre(view)) : !boxContains(loadedBox, view))

  const place = (open?.kind === 'place' && pins.find((p) => p.key === open.key)) || null
  const browse: Browse | null = place
    ? { kind: 'place', pin: place }
    : open?.kind === 'sport'
      ? open
      : null
  // The map looks where the list does: at the chosen game's place, else at all of them.
  const chosen = (chosenKey && pins.find((p) => p.key === chosenKey)) || place
  const sportPins =
    open?.kind === 'sport' && !open.apart
      ? pins.filter(
          (p) =>
            (!open.view || inBox(open.view, p.location)) &&
            p.sports.some((s) => s.sport === open.sport),
        )
      : []

  // Nothing here after a search: on a phone, show the empty state's way out, not just a count.
  const emptyResult = layout === 'phone' && pins.length === 0
  useEffect(() => {
    if (emptyResult) setSnap((s) => (s === 'peek' ? 'half' : s))
  }, [emptyResult, pins])

  const startBrowsing = (next: NonNullable<typeof open>, to: Snap = 'half') => {
    if (!browse) viewBefore.current = viewRef.current
    setOpen(next)
    setChosen(null)
    // On a phone a place keeps the map over the sheet; a sport's games take the whole screen.
    if (!desktop) setSnap((snap) => (snap === 'peek' || to === 'full' ? to : snap))
    document.getElementById('games-list-list')?.scrollTo({ top: 0 })
  }
  const openPlace = (key: string) => startBrowsing({ kind: 'place', key })
  const openSport = (sport: string, apart: boolean) =>
    startBrowsing({ kind: 'sport', sport, apart, view: filterView }, 'full')
  const onBack = () => {
    const from =
      open?.kind === 'sport'
        ? `${open.apart ? '[aria-labelledby="games-apart"] ' : ''}[data-sport="${open.sport}"]`
        : '#games-list h2'
    stopBrowsing()
    // The keyboard goes back to where it left the stack.
    setTimeout(() => document.querySelector<HTMLElement>(from)?.focus({ preventScroll: true }))
  }

  const openFilters = () => {
    if (filtersUsed) filtersRef.current?.showModal()
    else setFiltersUsed(true)
  }
  const activeFilters = (filters.sport ? 1 : 0) + (filters.day ? 1 : 0)

  // The status: in the list header on a desktop, under the chips on a phone (kept clear).
  const statusLine = (variant: 'inline' | 'pill') => (
    <MapStatusLine
      variant={variant}
      pending={pending}
      wide={wide}
      stale={stale}
      inView={inView}
      onSearchArea={() => view && go({ box: view })}
    />
  )
  // One line: what is in view, the filters, and (phones) the create button. The rest (the day
  // picker on phones, the notes, the legend) is in the filters sheet.
  const browseTitle = place
    ? place.venueName
    : open?.kind === 'sport'
      ? (sports.find((s) => s.id === open.sport)?.label ?? open.sport)
      : ''
  const header = browse ? (
    <Suspense fallback={<h2 className="deck-title truncate">{browseTitle}</h2>}>
      <h1 className="sr-only">{title}</h1>
      <PlaceHeader
        title={browseTitle}
        sport={open?.kind === 'sport' ? open.sport : null}
        pins={sportPins}
        apart={open?.kind === 'sport' && open.apart ? apart : null}
        atLeast={capped && !place}
        pin={place}
        onBack={onBack}
        onTrip={open?.kind === 'sport' && open.apart ? null : () => setTrip(shown.current)}
      />
    </Suspense>
  ) : area ? (
    <>
      <h1 className="sr-only">{title}</h1>
      {areaHead}
      <Hydrated then={hydrated} />
    </>
  ) : (
    <Suspense fallback={<h1 className="deck-title">{title}</h1>}>
      <h1 className="sr-only">{title}</h1>
      <AreaHeader
        inView={inView}
        activeFilters={activeFilters}
        status={desktop && <Suspense fallback={null}>{statusLine('inline')}</Suspense>}
        create={create}
        onFilters={openFilters}
      />
      <Hydrated then={hydrated} />
    </Suspense>
  )

  // A native modal sheet (focus stays inside, Esc closes it, focus returns to the button),
  // loaded the first time it opens.
  const filtersSheet = filtersUsed && (
    <Suspense fallback={null}>
      <FiltersSheet
        ref={filtersRef}
        title={t('filters.title')}
        day={filters.day}
        days={days}
        unplaced={unplaced}
        more={more}
        onDay={(day) => go({ day })}
      />
    </Suspense>
  )

  const query = {
    box: boxParam(loadedBox),
    area: code,
    sport: filters.sport,
    day: filters.day,
    for: filters.for,
    level: filters.level,
  }

  const headPx = !area || browse ? undefined : city ? 160 : 96
  const peekPx = peekHeight(headPx, !city || !!browse)
  // The full sheet of games lies over the sports and the search: neither can be reached under it.
  const under = layout === 'phone' && browse !== null && snap === 'full'
  const chromeBottom = desktop ? 16 : Math.min(sheetPx, 420) + 12

  return (
    <div
      ref={frame}
      onClickCapture={onNavClick}
      className="bleed games-map"
      style={{
        ['--map-attrib-bottom' as string]: `${desktop ? (trip ? 16 : 84) : chromeBottom}px`,
        ...(chromeTop !== null && { height: `calc(100dvh - ${chromeTop}px - var(--lower-bar))` }),
      }}
    >
      <div className="games-map-top" inert={under}>
        <Suspense fallback={<div className="sport-row" />}>
          <SportRow
            sports={sports}
            current={filters.sport}
            tally={tally}
            // While games are browsed the map is at street level: count the view they were opened from.
            view={browse && !area ? viewBefore.current : filterView}
            atLeast={capped}
          />
          <Hydrated then={hydrated} />
        </Suspense>
        <span className="hidden shrink-0 lg:block">{create}</span>
      </div>
      <div
        className="games-map-main"
        data-float={area || trip ? '' : undefined}
        data-trip={trip ? '' : undefined}
      >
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
                lookAt={open && chosen ? [chosen] : sportPins}
                phone={!desktop}
                // The date strip and half a marker over it, or the peeking sheet.
                paddingBottom={desktop ? 144 : peekPx + 40}
                // Half a marker is above its place; phones keep a strip for the status.
                paddingTop={bandPx + (desktop || (area && !trip) ? 64 : 80)}
                covered={desktop ? 0 : sheetPx}
                now={now}
                onMove={onMove}
                onSelect={openPlace}
                onFailed={() => setMapFailed(true)}
                controlsBottom={chromeBottom}
                onLocate={locate}
                onWhole={() => {
                  stopBrowsing()
                  autoSearch.current = !area
                  mapApi.current?.fitHome()
                }}
              />
            </Suspense>
          )}

          <div
            data-map-search
            inert={under}
            className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col gap-2 lg:inset-x-4 lg:top-4"
          >
            <div ref={band}>
              <div className="pointer-events-auto flex lg:max-w-[26rem]">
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
              {layout === 'phone' && !browse && (
                <div className="flex justify-center">{statusLine('pill')}</div>
              )}
              <MapLocationNote loc={loc} located={me !== null} onLocated={onLocated} />
            </Suspense>
          </div>

          {desktop && !trip && (
            <div className="absolute bottom-4 left-4 z-10 max-w-[calc(100%-6.5rem)]">
              {dayFilter}
            </div>
          )}
        </div>

        <BottomSheet
          id="games-list"
          snap={snap}
          onSnap={setSnap}
          desktop={layout !== 'phone'}
          tall={browse !== null}
          cover={browse !== null}
          headPx={headPx}
          peekPx={peekPx}
          label={t('listLabel')}
          header={header}
          peek={
            layout === 'phone' &&
            !browse &&
            !city && (
              <Suspense fallback={null}>
                <PeekCard
                  pins={pinsInView}
                  me={me}
                  now={now}
                  onOpen={(pin) => openPlace(pin.key)}
                />
              </Suspense>
            )
          }
          onVisibleChange={layout ? setSheetPx : undefined}
        >
          {browse ? null : (
            <>
              {who}
              {inView === 0 && !pending ? empty : null}
              {/* It says people are waited for, so it counts the games with a free place. */}
              {free > 0 && (
                <p className="lead">
                  {tLead('lead', {
                    count: free,
                    plus: capped ? '+' : '',
                    area: area?.label ?? tLead('here'),
                  })}
                </p>
              )}
              {areaGames}
            </>
          )}
          <div className={cn('transition-opacity duration-fast', pending && 'opacity-60')}>
            {/* An empty stack still keeps its room: the balls rise above their cards. */}
            <Suspense fallback={null}>
              {!(open?.kind === 'sport' && open.apart) && (browse || !areaRows) && (
                <Deck
                  games={games}
                  until={until}
                  pins={pins}
                  browse={browse}
                  view={filterView}
                  query={query}
                  atLeast={capped}
                  onSport={(sport) => openSport(sport, false)}
                  onChoose={setChosen}
                  first={open?.kind === 'place' ? open.game : undefined}
                  onShow={(g) => (shown.current = g)}
                />
              )}
              {apart.length > 0 && (!browse || (open?.kind === 'sport' && open.apart)) && (
                <section aria-labelledby="games-apart" className={browse ? undefined : 'mt-6'}>
                  <h2 id="games-apart" className={browse ? 'sr-only' : 'deck-title'}>
                    {t('elsewhere')}
                  </h2>
                  <Deck
                    games={apart}
                    until={null}
                    pins={NO_PINS}
                    browse={browse}
                    view={null}
                    query={query}
                    atLeast={false}
                    onSport={(sport) => openSport(sport, true)}
                    onChoose={setChosen}
                  />
                </section>
              )}
              <Hydrated then={hydrated} />
            </Suspense>
            {capped && !browse && (
              <p className="deck-hint">{t('deck.capped', { count: pins.length })}</p>
            )}
          </div>
          {!browse && areaAfter}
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
