'use client'

import { SlidersHorizontal } from 'lucide-react'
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
  boxAround,
  boxCentre,
  boxContains,
  inBox,
  MAP_ZOOM,
  tooWide,
  type LatLng,
  type MapBox,
} from '@/lib/map-box'
import type { MapPin } from '@/lib/games-map'
import { clsx as cn } from 'clsx'
import { BottomSheet, PEEK_PX, type Snap } from './BottomSheet'
import type { MapCanvasProps, MapHandle, MapMove } from './MapCanvas'
import type { MapSearchHandle, PlacePick } from './MapSearch'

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

// The phone's peek card, its own chunk for the same reason.
const PeekCard = lazy(() => import('./PeekCard'))
const FiltersSheet = lazy(() => import('./FiltersSheet'))
const MapLocationNote = lazy(() => import('./MapStatus'))
const MapStatusLine = lazy(() => import('./MapStatus').then((m) => ({ default: m.MapStatusLine })))
// The search box rides on the map: its own chunk, like the map, so the first load holds only
// the list. Its frame is drawn at once (the same size), so nothing moves when it arrives.
const MapSearch = lazy(() => import('./MapSearch').then((m) => ({ default: m.MapSearch })))
const searchFrame = (trailing: ReactNode) => (
  <div className="flex h-[3.375rem] min-w-0 flex-1 items-center justify-end bg-surface pr-1">
    {trailing}
  </div>
)

/**
 * `for`: a captain's view, both kinds, per person or their team's (lib/server/games-map);
 * null for anyone else (games per person, no switch).
 */
type GamesFor = 'all' | 'me' | 'team'
type Filters = { sport: string | null; day: string | null; for: GamesFor | null }

const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

export function GamesMapShell({
  title,
  pins,
  loadedBox,
  viewBox,
  filters,
  sportFilter,
  dayFilter,
  days,
  nowIso,
  maxBoxDeg,
  create,
  unplaced,
  more,
  empty,
  legend,
  children,
}: {
  /** The page's h1. */
  title: string
  pins: MapPin[]
  /** The box the server searched (the view and a margin). */
  loadedBox: MapBox
  /** The box the map opens on (the URL's). */
  viewBox: MapBox
  filters: Filters
  /** Server-rendered filter links (`a[data-nav]`), see MapFilters. */
  sportFilter: ReactNode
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
  /** What the pins' marks mean (server-rendered), in the filters sheet. */
  legend: ReactNode
  /** The server-rendered list. */
  children: ReactNode
}) {
  const t = useTranslations('GamesMap')
  const router = useRouter()
  const pathname = usePathname()
  const now = useMemo(() => new Date(nowIso), [nowIso])
  const [pending, startTransition] = useTransition()
  // React (the build inside Next 15.5) can miss that the new list has arrived: the navigation then
  // stays pending for good (about 1 in 60 in a stress run). Any update makes it look again.
  const [, look] = useState(0)
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => look((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [pending])

  const mapApi = useRef<MapHandle>(null)
  const search = useRef<MapSearchHandle>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const filtersRef = useRef<HTMLDialogElement>(null)
  const [filtersUsed, setFiltersUsed] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  // The page's chrome above the map (top bar, sub-tabs), measured: the map fills the rest of
  // the screen, so the sheet's peek is never below the fold.
  const [chromeTop, setChromeTop] = useState<number | null>(null)
  // The search field and the chips over the map, measured: the camera keeps pins below them.
  const band = useRef<HTMLDivElement>(null)
  const [bandPx, setBandPx] = useState(0)
  const [view, setView] = useState<MapBox | null>(null)
  const viewRef = useRef<MapBox | null>(null)
  const [hoverKey, setHover] = useState<string | null>(null)
  const [selectedKey, setSelected] = useState<string | null>(null)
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
  const autoSearch = useRef(true)
  /** A place picked before the map was ready. */
  const pendingPick = useRef<PlacePick | null>(null)

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => {
      setLayout(mq.matches ? 'desktop' : 'phone')
      if (frame.current) setChromeTop(frame.current.getBoundingClientRect().top + window.scrollY)
      if (band.current) setBandPx(band.current.offsetTop + band.current.offsetHeight)
    }
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  // The filters the player last asked for. While a navigation is pending the props still hold
  // the previous ones, so a second change (say, the map's own search) builds on these instead.
  const wanted = useRef<Filters>(filters)
  useEffect(() => {
    wanted.current = { sport: filters.sport, day: filters.day, for: filters.for }
  }, [filters.sport, filters.day, filters.for])

  const go = useCallback(
    (next: Partial<Filters> & { box?: MapBox }) => {
      const f: Filters = { ...wanted.current }
      if (next.sport !== undefined) f.sport = next.sport
      if (next.day !== undefined) f.day = next.day
      if (next.for !== undefined) f.for = next.for
      wanted.current = f
      const q = new URLSearchParams()
      q.set('box', boxParam(next.box ?? viewRef.current ?? viewBox))
      if (f.sport) q.set('sport', f.sport)
      if (f.day) q.set('day', f.day)
      if (f.for === 'me' || f.for === 'team') q.set('for', f.for)
      setSelected(null)
      startTransition(() => router.replace(`${pathname}?${q.toString()}`, { scroll: false }))
    },
    [viewBox, pathname, router],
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
    const a = target.closest<HTMLAnchorElement>('a[data-nav]')
    if (!a) return
    e.preventDefault()
    // A link changes one filter (its data-nav); the other may have changed since it rendered.
    const params = new URL(a.href).searchParams
    if (a.dataset.nav === 'for') {
      const view = params.get('for')
      go({ for: view === 'me' || view === 'team' ? view : 'all' })
    } else {
      const field = a.dataset.nav === 'day' ? 'day' : 'sport'
      go({ [field]: params.get(field) })
    }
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
      if (auto && !m.byUser && !tooWide(m.view, maxBoxDeg) && !boxContains(loadedBox, m.view)) {
        go({ box: m.view })
      }
    },
    [go, loadedBox, maxBoxDeg],
  )

  const fly = (p: PlacePick) => {
    if (mapApi.current) {
      autoSearch.current = true
      mapApi.current.flyTo(p.centre, p.zoom)
    } else {
      // The map is still loading (or unavailable): search there now, and move the map there
      // once it is up (it was created on the old box).
      pendingPick.current = p
      go({ box: boxAround(p.centre, 0.04 * 2 ** (MAP_ZOOM.area - p.zoom)) })
    }
  }

  // Location: only when the player asks, rounded on the client, never sent as such.
  const locate = () => {
    setLoc('locating')
    void import('./locate')
      .then((m) => m.locate())
      .catch(() => 'unavailable' as const)
      .then((r) => {
        if (typeof r === 'string') {
          setLoc(r)
          search.current?.openPicker()
          return
        }
        setMe(r.me)
        setLoc('idle')
        fly(r.pick)
      })
  }

  // What is in view: the list shows only that while the view is inside the loaded box.
  const filterView = view && boxContains(loadedBox, view) ? view : null
  const pinsInView = filterView ? pins.filter((p) => inBox(filterView, p.location)) : pins
  const inView = pinsInView.reduce((n, p) => n + p.count, 0)
  const wide = view !== null && tooWide(view, maxBoxDeg)
  const stale = view !== null && !wide && !boxContains(loadedBox, view)

  // Nothing here after a search: on a phone, show the empty state's way out, not just a count.
  const emptyResult = layout === 'phone' && pins.length === 0
  useEffect(() => {
    if (emptyResult) setSnap((s) => (s === 'peek' ? 'half' : s))
  }, [emptyResult, pins])

  const scrollToPin = (key: string, focus = false) => {
    const first = listRef.current?.querySelector<HTMLElement>(`[data-pin-key="${CSS.escape(key)}"]`)
    if (!first) return
    first.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    if (focus) first.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true })
  }

  const onSelect = (key: string | null) => {
    setSelected(key)
    if (key && desktop) scrollToPin(key)
  }

  const dayLabel = filters.day
    ? (days.find((d) => d.key === filters.day)?.label ?? filters.day)
    : t('days.all')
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
  const searchEnd = desktop && <span className="flex shrink-0 [&>a]:h-11">{create}</span>

  // One line: what is in view and when, the filters, and (phones) the create button. The rest
  // (the day picker on phones, the notes, the legend) is in the filters sheet.
  const header = (
    <div className="flex h-full items-center gap-2">
      <h1 className="sr-only">{title}</h1>
      {/* The map pill announces changes (role=status); this heading does not repeat them. */}
      <h2 className="caps min-w-0 flex-1 truncate text-lg leading-tight lg:text-xl">
        {t('header.count', { count: inView, day: dayLabel })}
      </h2>
      {desktop && <Suspense fallback={null}>{statusLine('inline')}</Suspense>}
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          if (filtersUsed) filtersRef.current?.showModal()
          else setFiltersUsed(true)
        }}
        className="btn btn-secondary shrink-0 px-3"
      >
        <SlidersHorizontal aria-hidden className="size-4" />
        {t('filters.open')}
        {activeFilters > 0 && (
          <>
            <span
              aria-hidden
              className="numerals grid size-5 place-items-center bg-foreground text-xs text-background"
            >
              {activeFilters}
            </span>
            <span className="sr-only">, {t('filters.active', { count: activeFilters })}</span>
          </>
        )}
      </button>
      <span className="shrink-0 lg:hidden">{create}</span>
    </div>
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
        legend={legend}
        onDay={(day) => go({ day })}
      />
    </Suspense>
  )

  const openInList = (pin: MapPin) => {
    if (!desktop && snap === 'peek') setSnap('half')
    setTimeout(() => scrollToPin(pin.key, true), desktop ? 0 : 250)
  }

  const chromeBottom = desktop ? 16 : Math.min(sheetPx, 420) + 12

  return (
    <div
      ref={frame}
      onClickCapture={onNavClick}
      className="bleed relative flex h-[calc(100dvh-7.75rem)] min-h-[30rem] overflow-hidden"
      style={{
        ['--map-attrib-bottom' as string]: `${desktop ? 76 : chromeBottom}px`,
        ...(chromeTop !== null && { height: `calc(100dvh - ${chromeTop}px)` }),
      }}
    >
      <div className="relative min-w-0 flex-1 bg-muted" aria-label={t('mapLabel')} role="region">
        {layout === null ? null : mapFailed ? (
          <p className="absolute inset-x-4 top-40 bg-surface p-3 text-sm">{t('mapUnavailable')}</p>
        ) : (
          <Suspense fallback={null}>
            <MapCanvas
              handleRef={mapApi}
              initialBox={viewBox}
              pins={pins}
              me={me}
              hoverKey={hoverKey}
              selectedKey={selectedKey}
              paddingBottom={desktop ? 0 : PEEK_PX}
              // A pin hangs about 44px above its place; phones keep a strip for the status.
              paddingTop={bandPx + (desktop ? 52 : 96)}
              now={now}
              onMove={onMove}
              onSelect={onSelect}
              onHover={setHover}
              onFailed={() => setMapFailed(true)}
              controlsBottom={chromeBottom}
              onLocate={locate}
              onPopupClose={() => setSelected(null)}
              onPopupView={openInList}
              list={listRef}
              listView={filterView}
            />
          </Suspense>
        )}

        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col gap-2 lg:inset-x-4 lg:top-4">
          <div ref={band} className="flex flex-col gap-2">
            <div className="pointer-events-auto flex">
              <Suspense fallback={searchFrame(searchEnd)}>
                <MapSearch
                  handleRef={search}
                  mapCentre={() => (viewRef.current ? boxCentre(viewRef.current) : null)}
                  onPick={fly}
                  onNearMe={locate}
                  locating={loc === 'locating'}
                  trailing={searchEnd}
                />
              </Suspense>
            </div>
            <div className="pointer-events-auto">{sportFilter}</div>
          </div>
          <Suspense fallback={null}>
            {layout === 'phone' && <div className="flex justify-center">{statusLine('pill')}</div>}
            <MapLocationNote loc={loc} located={me !== null} />
          </Suspense>
        </div>

        {desktop && (
          <div className="absolute bottom-4 left-4 z-10 max-w-[calc(100%-6rem)]">{dayFilter}</div>
        )}
      </div>

      <BottomSheet
        id="games-list"
        snap={snap}
        onSnap={setSnap}
        desktop={layout !== 'phone'}
        label={t('listLabel')}
        handleLabel={{
          name: t('sheet.handle'),
          expand: t('sheet.expand'),
          collapse: t('sheet.collapse'),
        }}
        header={header}
        peek={
          layout === 'phone' && (
            <Suspense fallback={null}>
              <PeekCard pins={pinsInView} me={me} now={now} onOpen={openInList} />
            </Suspense>
          )
        }
        onVisibleChange={setSheetPx}
      >
        <div ref={listRef}>
          {inView === 0 && !pending ? empty : null}
          <div className={cn('transition-opacity duration-fast', pending && 'opacity-60')}>
            {children}
          </div>
        </div>
      </BottomSheet>
      {filtersSheet}
    </div>
  )
}
