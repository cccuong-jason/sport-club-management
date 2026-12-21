'use client'

import type { MapPlace, OpenMatchPin } from '@scm/contract'
import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react'
import { Link } from '@/i18n/routing'
import {
  boxAround,
  boxCentre,
  boxContains,
  inBox,
  MAP_ZOOM,
  roundCoord,
  roundPosition,
  tooWide,
  type LatLng,
  type MapBox,
} from '@/lib/games-map'
import { clsx as cn } from 'clsx'
import { BottomSheet, PEEK_PX, type Snap } from './BottomSheet'
import type { MapCanvasProps, MapHandle, MapMove } from './MapCanvas'
import { MapSearch, type MapSearchHandle, type PlacePick } from './MapSearch'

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

type Filters = { sport: string | null; day: string | null }

type Sync = {
  hoverKey: string | null
  selectedKey: string | null
  setHover: (key: string | null) => void
  /** The viewport, when the list should show only what is in it. */
  view: MapBox | null
}

const SyncContext = createContext<Sync>({
  hoverKey: null,
  selectedKey: null,
  setHover: () => {},
  view: null,
})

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
  createHref,
  unplaced,
  more,
  empty,
  children,
}: {
  /** The page's h1. */
  title: string
  pins: OpenMatchPin[]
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
  createHref: string
  unplaced: number
  more: boolean
  /** Shown when no game is in view (see MapFilters' EmptyArea). */
  empty: ReactNode
  /** The server-rendered list. */
  children: ReactNode
}) {
  const t = useTranslations('GamesMap')
  const tProvinces = useTranslations('SeoPages.provinces')
  const tName = useTranslations('VenueName')
  const router = useRouter()
  const pathname = usePathname()
  const now = useMemo(() => new Date(nowIso), [nowIso])
  const [pending, startTransition] = useTransition()

  const mapApi = useRef<MapHandle>(null)
  const search = useRef<MapSearchHandle>(null)
  const listRef = useRef<HTMLDivElement>(null)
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
    const on = () => setLayout(mq.matches ? 'desktop' : 'phone')
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  // The filters the player last asked for. While a navigation is pending the props still hold
  // the previous ones, so a second change (say, the map's own search) builds on these instead.
  const wanted = useRef<Filters>(filters)
  useEffect(() => {
    wanted.current = { sport: filters.sport, day: filters.day }
  }, [filters.sport, filters.day])

  const go = useCallback(
    (next: Partial<Filters> & { box?: MapBox }) => {
      const f: Filters = { ...wanted.current }
      if (next.sport !== undefined) f.sport = next.sport
      if (next.day !== undefined) f.day = next.day
      wanted.current = f
      const q = new URLSearchParams()
      q.set('box', boxParam(next.box ?? viewRef.current ?? viewBox))
      if (f.sport) q.set('sport', f.sport)
      if (f.day) q.set('day', f.day)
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
    const field = a.dataset.nav === 'day' ? 'day' : 'sport'
    go({ [field]: new URL(a.href).searchParams.get(field) })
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
    if (!('geolocation' in navigator)) {
      setLoc('unavailable')
      search.current?.openPicker()
      return
    }
    setLoc('locating')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = roundPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setMe(p)
        setLoc('idle')
        // The map (and so the URL) centres on a coarser point, about 1 km.
        fly({
          centre: { lat: roundCoord(p.lat, 2), lng: roundCoord(p.lng, 2) },
          zoom: MAP_ZOOM.area + 1,
        })
      },
      (err) => {
        setLoc(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable')
        search.current?.openPicker()
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    )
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

  const cityName = (id: string) =>
    tProvinces.has(id as Parameters<typeof tProvinces>[0])
      ? tProvinces(id as Parameters<typeof tProvinces>[0])
      : id
  const venueLabel = (p: Extract<MapPlace, { kind: 'venue' }>) =>
    p.name ||
    (p.nameLabel
      ? tName(p.nameLabel.key as Parameters<typeof tName>[0], p.nameLabel.params ?? {})
      : '')
  const sync = useMemo<Sync>(
    () => ({ hoverKey, selectedKey, setHover, view: filterView }),
    [hoverKey, selectedKey, filterView],
  )

  const pill = pending ? (
    <span role="status">{t('searching')}</span>
  ) : wide ? (
    <span role="status">{t('zoomInToSearch')}</span>
  ) : stale ? (
    <button
      type="button"
      onClick={() => view && go({ box: view })}
      className="font-bold text-action-ink focus-visible:outline-none"
    >
      {t('searchArea')}
    </button>
  ) : (
    <span role="status">{t('inView', { count: inView })}</span>
  )

  const locMessage =
    loc === 'locating'
      ? t('location.locating')
      : loc === 'denied'
        ? t('location.denied')
        : loc === 'unavailable'
          ? t('location.unavailable')
          : null

  const header = (
    <div className="flex h-full flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {title}
          </h1>
          {/* The map pill announces changes (role=status); this heading does not repeat them. */}
          <h2 className="truncate text-lg font-bold leading-tight">
            {t('inView', { count: inView })}
          </h2>
        </div>
        <Link
          href={createHref}
          className="inline-flex h-9 shrink-0 items-center rounded-md bg-action px-3 text-sm font-semibold text-action-foreground hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:hidden"
        >
          {t('create')}
        </Link>
      </div>
      {!desktop && (
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('days.label')}</span>
          <select
            value={filters.day ?? ''}
            onChange={(e) => go({ day: e.target.value || null })}
            className="h-9 min-w-0 flex-1 rounded-md border bg-card px-2 text-sm"
          >
            <option value="">{t('days.all')}</option>
            {days.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {(unplaced > 0 || more) && desktop && (
        <p className="text-xs text-muted-foreground">
          {more && t('more')} {unplaced > 0 && t('unplaced', { count: unplaced })}
        </p>
      )}
    </div>
  )

  const chromeBottom = desktop ? 16 : Math.min(sheetPx, 420) + 12

  return (
    <SyncContext.Provider value={sync}>
      <div
        onClickCapture={onNavClick}
        className="relative -mx-4 -my-5 flex h-[calc(100dvh-6rem)] min-h-[30rem] overflow-hidden lg:-mx-6 lg:-my-6"
        style={{
          ['--map-attrib-bottom' as string]: `${desktop ? 76 : chromeBottom}px`,
        }}
      >
        <div className="relative min-w-0 flex-1 bg-muted" aria-label={t('mapLabel')} role="region">
          {layout === null ? null : mapFailed ? (
            <p className="absolute inset-x-4 top-40 rounded-md border bg-card p-3 text-sm">
              {t('mapUnavailable')}
            </p>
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
                now={now}
                onMove={onMove}
                onSelect={onSelect}
                onHover={setHover}
                onFailed={() => setMapFailed(true)}
                controlsBottom={chromeBottom}
                onLocate={locate}
                onPopupClose={() => setSelected(null)}
                onPopupView={(pin) => {
                  if (!desktop && snap === 'peek') setSnap('half')
                  setTimeout(() => scrollToPin(pin.key, true), desktop ? 0 : 250)
                }}
              />
            </Suspense>
          )}

          <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col gap-2 lg:inset-x-4 lg:top-4">
            <div className="pointer-events-auto flex max-w-2xl items-center gap-2">
              <MapSearch
                handleRef={search}
                mapCentre={() => (viewRef.current ? boxCentre(viewRef.current) : null)}
                onPick={fly}
                onNearMe={locate}
                locating={loc === 'locating'}
                cityName={cityName}
                venueLabel={venueLabel}
              />
              <Link
                href={createHref}
                className="hidden h-11 shrink-0 items-center rounded-md bg-action px-4 text-sm font-semibold text-action-foreground shadow-float hover:bg-action/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background lg:inline-flex"
              >
                {t('create')}
              </Link>
            </div>
            <div className="pointer-events-auto">{sportFilter}</div>
            <div className="flex justify-center">
              <div className="pointer-events-auto inline-flex min-h-9 items-center gap-2 rounded-full border bg-card/95 px-3 text-sm shadow-float">
                {pill}
              </div>
            </div>
            <p
              aria-live="polite"
              className={cn(
                'pointer-events-auto max-w-md rounded-md border bg-card/95 p-2 text-xs shadow-float',
                !locMessage && 'sr-only',
              )}
            >
              {locMessage}
              {loc === 'idle' && me && t('location.privacy')}
            </p>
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
          onVisibleChange={setSheetPx}
        >
          <div ref={listRef}>
            {inView === 0 && !pending ? empty : null}
            <div className={cn('transition-opacity duration-fast', pending && 'opacity-60')}>
              {children}
            </div>
            {(unplaced > 0 || more) && !desktop && (
              <p className="mt-4 text-xs text-muted-foreground">
                {more && t('more')} {unplaced > 0 && t('unplaced', { count: unplaced })}
              </p>
            )}
          </div>
        </BottomSheet>
      </div>
    </SyncContext.Provider>
  )
}

/**
 * One game in the list, around a server-rendered match card: hovering or focusing it lights
 * its pin; it is lit when its pin is; outside the map's view it hides.
 */
export function GameListItem({
  pinKey,
  location,
  children,
}: {
  pinKey: string | null
  location: LatLng | null
  children: ReactNode
}) {
  const { hoverKey, selectedKey, setHover, view } = useContext(SyncContext)
  const lit = pinKey !== null && (pinKey === hoverKey || pinKey === selectedKey)
  const hidden = view !== null && location !== null && !inBox(view, location)
  return (
    <li
      hidden={hidden}
      data-pin-key={pinKey ?? undefined}
      onMouseEnter={() => pinKey && setHover(pinKey)}
      onMouseLeave={() => pinKey && setHover(null)}
      onFocusCapture={() => pinKey && setHover(pinKey)}
      onBlurCapture={() => pinKey && setHover(null)}
      className={cn(
        'scroll-mt-4 rounded-md transition-shadow duration-fast',
        lit && 'ring-2 ring-action-ink ring-offset-2 ring-offset-background',
      )}
    >
      {children}
    </li>
  )
}

/** A day's games; hidden when none of them is in the map's view. */
export function GameDayGroup({
  title,
  locations,
  children,
}: {
  title: string
  locations: (LatLng | null)[]
  children: ReactNode
}) {
  const { view } = useContext(SyncContext)
  const hidden = view !== null && locations.every((l) => l !== null && !inBox(view, l))
  return (
    <section hidden={hidden} className="mt-4 first:mt-0">
      <h3 className="sticky top-0 z-[1] -mx-1 mb-2 bg-background/95 px-1 py-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {title}
      </h3>
      <ul className="flex flex-col gap-3">{children}</ul>
    </section>
  )
}
