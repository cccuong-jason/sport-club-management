'use client'

import { Map as MapLibre, Marker, Popup, setWorkerUrl, type MapMouseEvent } from 'maplibre-gl'
import { Locate, Minus, Plus } from 'lucide-react'
import 'maplibre-gl/dist/maplibre-gl.css'
import '@/styles/games-map.css'
import { useListSync } from './list-sync'
import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useTranslations } from 'next-intl'
import {
  closingSoon,
  inBox,
  MAP_ZOOM,
  pinSport,
  type LatLng,
  type MapBox,
  type MapPin,
} from '@/lib/games-map'
import { clusterPins, expansionZoom, type MapNode } from '@/lib/map-clusters'
import { buildMapStyle, readMapColors } from '@/lib/map-style'
import { trustKeyOf } from '@/components/match/parts'
import { ClusterMarker, FanChip, type FanPlace } from './ClusterMarker'
import { MeDot, PinPopup, VenuePin } from './Pins'
import { kickoffTime, weekdayDate, whenKey } from './time'

/*
 * The map island (ADR 0055), loaded lazily by the Games page only: MapLibre GL JS on OpenFreeMap
 * vector tiles in our own token colours. Pins, clusters, the player's dot and the popup are
 * React elements portalled into MapLibre markers, so they are real buttons with labels.
 */

// The worker ships as its own file next to the main module; webpack emits it as an asset.
setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href)

/**
 * Where a place's tip must sit for its open card to clear the overlays above the map: the
 * search, chips and pill (about 150px) plus the card (about 230px) and the pin.
 */
const POPUP_CLEAR_TOP = 450

export type MapHandle = {
  zoomBy(delta: number): void
  flyTo(centre: LatLng, zoom?: number): void
  /** Pans so a place is in view (no zoom change when it already is). */
  reveal(at: LatLng): void
}

export type MapMove = { view: MapBox; zoom: number; byUser: boolean }

export type MapCanvasProps = {
  handleRef: Ref<MapHandle>
  /** The box the map opens on. */
  initialBox: MapBox
  pins: MapPin[]
  me: LatLng | null
  hoverKey: string | null
  selectedKey: string | null
  /** Map space covered by the list sheet (phones), kept clear when the map centres. */
  paddingBottom: number
  /** Map space under the search field, the chips and (phones) the status: pins are framed below it. */
  paddingTop: number
  now: Date
  onMove: (m: MapMove) => void
  onSelect: (key: string | null) => void
  onHover: (key: string | null) => void
  onFailed: () => void
  /** Zoom and "near me" buttons, drawn with the map (they need it). */
  controlsBottom: number
  onLocate: () => void
  onPopupClose: () => void
  onPopupView: (pin: MapPin) => void
  /** The server-rendered list, kept in step with the map (list-sync.ts). */
  list: RefObject<HTMLElement | null>
  /** The view the list follows; null while it is not inside the loaded box. */
  listView: MapBox | null
}

type Slot = { id: string; el: HTMLElement; marker: Marker }

/**
 * The view: the map left clear of the overlays (the camera's padding), so the URL's box is what
 * the player can see, and the same box frames the same view on a reload (no search on arrival).
 * North up, no tilt: two corners are the box.
 */
const boxOf = (map: MapLibre): MapBox => {
  const pad = map.getPadding()
  const p = {
    top: pad.top ?? 0,
    right: pad.right ?? 0,
    bottom: pad.bottom ?? 0,
    left: pad.left ?? 0,
  }
  const { clientWidth: w, clientHeight: h } = map.getContainer()
  if (w - p.left - p.right < 40 || h - p.top - p.bottom < 40) {
    const b = map.getBounds()
    return { minLat: b.getSouth(), minLng: b.getWest(), maxLat: b.getNorth(), maxLng: b.getEast() }
  }
  const nw = map.unproject([p.left, p.top])
  const se = map.unproject([w - p.right, h - p.bottom])
  return { minLat: se.lat, minLng: nw.lng, maxLat: nw.lat, maxLng: se.lng }
}

export default function MapCanvas(props: MapCanvasProps) {
  const container = useRef<HTMLDivElement>(null)
  useListSync(props.list, {
    view: props.listView,
    hoverKey: props.hoverKey,
    selectedKey: props.selectedKey,
    onHover: props.onHover,
    rows: props.pins,
  })
  const mapRef = useRef<MapLibre | null>(null)
  const slots = useRef(new Map<string, Slot>())
  const live = useRef(props)
  live.current = props
  const t = useTranslations('GamesMap')
  const tSports = useTranslations('Sports')
  const locale = useLocale()
  const localeRef = useRef(locale)
  localeRef.current = locale
  const label = t('mapLabel')
  const labelRef = useRef(label)
  labelRef.current = label
  const sportLabel = (id: string) =>
    tSports.has(id as Parameters<typeof tSports>[0])
      ? tSports(id as Parameters<typeof tSports>[0])
      : id
  const whenLabel = (iso: string) => {
    const w = whenKey(iso, props.now)
    return `${w ? t(`when.${w}`) : weekdayDate(iso, locale)} ${kickoffTime(iso, locale)}`
  }
  const dayLabel = (iso: string) => {
    const w = whenKey(iso, props.now)
    return w ? t(`when.${w}`) : weekdayDate(iso, locale)
  }
  const pinLabel = (p: MapPin) =>
    [
      t('pin.label', { venue: p.venueName, count: p.count, when: whenLabel(p.next.startsAt) }),
      p.games > 0 ? t('pin.perPlayer', { count: p.games }) : null,
      p.fitsLevel ? t('pin.fits') : null,
      closingSoon(p.next, props.now) ? t('pin.closing') : null,
    ]
      .filter(Boolean)
      .join(', ')
  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState<number | null>(null)
  const [mounted, setMounted] = useState<Slot[]>([])
  const [popupEl, setPopupEl] = useState<HTMLElement | null>(null)
  const [meEl, setMeEl] = useState<HTMLElement | null>(null)
  // The cluster fanned out (one block of places), and on phones the place its chip shows.
  const [fan, setFan] = useState<string | null>(null)
  const [chip, setChip] = useState<FanPlace | null>(null)
  const phone = props.paddingBottom > 0
  // The attribution's height (it wraps to two lines on a phone while open): the phone's fan
  // chip sits above it, never over it.
  const [attribPx, setAttribPx] = useState(0)

  // Create the map once; props reach handlers through `live`.
  useEffect(() => {
    const el = container.current
    if (!el) return
    let map: MapLibre
    try {
      map = new MapLibre({
        container: el,
        style: buildMapStyle(readMapColors(el), { locale: localeRef.current }),
        bounds: [
          [live.current.initialBox.minLng, live.current.initialBox.minLat],
          [live.current.initialBox.maxLng, live.current.initialBox.maxLat],
        ],
        fitBoundsOptions: { padding: 0 },
        minZoom: MAP_ZOOM.min,
        maxZoom: MAP_ZOOM.max,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: { compact: true },
        // The canvas is a keyboard target (arrows pan, +/- zoom); its label says what it is.
        keyboard: true,
      })
    } catch {
      live.current.onFailed()
      return
    }
    map.touchZoomRotate.disableRotation()
    // The search field and the chips cover the top of the map, the sheet its bottom on phones:
    // the camera frames the URL's box in the space left, so no pin starts under them.
    const start = live.current.initialBox
    map.setPadding({
      top: live.current.paddingTop,
      right: 0,
      bottom: live.current.paddingBottom,
      left: 0,
    })
    map.fitBounds(
      [
        [start.minLng, start.minLat],
        [start.maxLng, start.maxLat],
      ],
      { padding: 0, duration: 0 },
    )
    const attrib = el.querySelector<HTMLElement>('.maplibregl-ctrl-bottom-right')
    const attribObserver = new ResizeObserver(() => setAttribPx(attrib?.offsetHeight ?? 0))
    if (attrib) attribObserver.observe(attrib)
    map.getCanvas().setAttribute('aria-label', labelRef.current)
    map.getCanvas().setAttribute('role', 'region')
    mapRef.current = map
    const emit = (byUser: boolean) =>
      live.current.onMove({ view: boxOf(map), zoom: map.getZoom(), byUser })
    map.on('load', () => {
      setReady(true)
      setZoom(map.getZoom())
      emit(false)
    })
    map.on('moveend', (e: { originalEvent?: unknown }) => emit(Boolean(e.originalEvent)))
    map.on('zoomend', () => setZoom(map.getZoom()))
    // A fan belongs to one view: any move or zoom folds it back.
    map.on('movestart', () => setFan(null))
    map.on('click', (e: MapMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas()) return
      setFan(null)
      live.current.onSelect(null)
    })

    // Follow the theme: rebuild the style from the tokens when <html class> changes.
    const observer = new MutationObserver(() =>
      map.setStyle(buildMapStyle(readMapColors(el), { locale: localeRef.current })),
    )
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    const placed = slots.current
    return () => {
      observer.disconnect()
      attribObserver.disconnect()
      for (const s of placed.values()) s.marker.remove()
      placed.clear()
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    // A number, not an object: setPadding fires a move, and a move re-renders the shell.
    mapRef.current?.setPadding({
      top: props.paddingTop,
      right: 0,
      bottom: props.paddingBottom,
      left: 0,
    })
  }, [props.paddingTop, props.paddingBottom, ready])

  useImperativeHandle(
    props.handleRef,
    () => ({
      zoomBy: (delta) => {
        const map = mapRef.current
        if (map) map.easeTo({ zoom: map.getZoom() + delta })
      },
      flyTo: (centre, z) =>
        mapRef.current?.flyTo({ center: [centre.lng, centre.lat], zoom: z, maxDuration: 2500 }),
      reveal: (at) => {
        const map = mapRef.current
        if (map && !inBox(boxOf(map), at)) map.easeTo({ center: [at.lng, at.lat] })
      },
    }),
    [],
  )

  // Pins and clusters for the current zoom (clusters do not depend on panning).
  const zoomStep = zoom === null ? null : Math.floor(zoom)
  const nodes = useMemo<MapNode<MapPin>[]>(
    () => (zoomStep === null ? [] : clusterPins(props.pins, zoomStep)),
    [props.pins, zoomStep],
  )
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const fanOpen = fan !== null && byId.has(fan)

  // Esc folds the fan wherever focus is (inside it, the marker hands focus back itself).
  useEffect(() => {
    if (!fanOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFan(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [fanOpen])

  // Keep one MapLibre marker per node; React renders into each marker's element.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const seen = new Set<string>()
    for (const n of nodes) {
      seen.add(n.id)
      const lngLat: [number, number] = [n.location.lng, n.location.lat]
      const slot = slots.current.get(n.id)
      if (slot) {
        slot.marker.setLngLat(lngLat)
        continue
      }
      const el = document.createElement('div')
      const marker = new Marker({ element: el, anchor: n.kind === 'pin' ? 'bottom' : 'center' })
        .setLngLat(lngLat)
        .addTo(map)
      slots.current.set(n.id, { id: n.id, el, marker })
    }
    for (const [id, s] of slots.current) {
      if (!seen.has(id)) {
        s.marker.remove()
        slots.current.delete(id)
      }
    }
    setMounted([...slots.current.values()])
  }, [nodes, ready])

  // The active pin sits above its neighbours.
  useEffect(() => {
    for (const s of mounted) {
      const active = s.id === props.hoverKey || s.id === props.selectedKey
      s.el.style.zIndex = s.id === fan ? '4' : active ? '3' : s.id.startsWith('c:') ? '1' : '2'
    }
  }, [mounted, props.hoverKey, props.selectedKey, fan])

  // The player's approximate position.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !props.me) return
    const el = document.createElement('div')
    const marker = new Marker({ element: el }).setLngLat([props.me.lng, props.me.lat]).addTo(map)
    setMeEl(el)
    return () => {
      marker.remove()
      setMeEl(null)
    }
  }, [props.me, ready])

  // The popup of the selected place.
  const selected = props.selectedKey
    ? (props.pins.find((p) => p.key === props.selectedKey) ?? null)
    : null
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !selected) return
    // Popups do not pan the map: bring the place to where its card fits clear of the search
    // field, the chips and (phones) the sheet, if it is not there already.
    const at = map.project([selected.location.lng, selected.location.lat])
    const { clientWidth: w, clientHeight: h } = map.getContainer()
    const bottom = h - props.paddingBottom
    if (at.y < POPUP_CLEAR_TOP || at.y > bottom - 48 || at.x < 150 || at.x > w - 150) {
      map.panBy([at.x - w / 2, at.y - Math.max(POPUP_CLEAR_TOP, (POPUP_CLEAR_TOP + bottom) / 2)])
    }
    const el = document.createElement('div')
    const popup = new Popup({
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      // MapLibre picks the side that keeps it on screen; the offsets clear the pin.
      offset: {
        center: [0, 0],
        top: [0, 8],
        bottom: [0, -44],
        left: [24, -22],
        right: [-24, -22],
        'top-left': [12, 8],
        'top-right': [-12, 8],
        'bottom-left': [12, -44],
        'bottom-right': [-12, -44],
      },
      maxWidth: 'none',
    })
      .setLngLat([selected.location.lng, selected.location.lat])
      .setDOMContent(el)
      .addTo(map)
    setPopupEl(el)
    return () => {
      popup.remove()
      setPopupEl(null)
    }
    // Re-open only when the selected place changes, not on every pins refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.key, ready])

  return (
    <>
      {/* MapLibre makes its container position: relative, so the box is the wrapper's. */}
      <div className="absolute inset-0">
        <div ref={container} className="scm-map h-full w-full" />
      </div>
      <div
        role="group"
        aria-label={t('controls.label')}
        style={{ bottom: props.controlsBottom }}
        className="absolute right-3 z-10 flex flex-col gap-0.5 lg:right-4"
      >
        {(
          [
            [
              t('controls.zoomIn'),
              Plus,
              () => mapRef.current?.easeTo({ zoom: mapRef.current.getZoom() + 1 }),
            ],
            [
              t('controls.zoomOut'),
              Minus,
              () => mapRef.current?.easeTo({ zoom: mapRef.current.getZoom() - 1 }),
            ],
            [t('controls.locate'), Locate, props.onLocate],
          ] as const
        ).map(([label, Icon, run]) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            onClick={run}
            className="grid size-11 place-items-center bg-surface hover:bg-surface-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Icon aria-hidden className="size-5" />
          </button>
        ))}
      </div>
      {mounted.map((s) => {
        const n = byId.get(s.id)
        if (!n) return null
        return createPortal(
          n.kind === 'pin' ? (
            <VenuePin
              pin={n.pin}
              label={pinLabel(n.pin)}
              active={n.id === props.hoverKey || n.id === props.selectedKey}
              closing={closingSoon(n.pin.next, props.now)}
              onSelect={() => props.onSelect(n.id)}
              onHover={(on) => props.onHover(on ? n.id : null)}
            />
          ) : (
            <ClusterMarker
              total={n.total}
              sports={n.sports}
              label={t('cluster.label', { count: n.total, places: n.members.length })}
              places={n.members.map((m) => ({
                key: m.key,
                label: pinLabel(m),
                venueName: m.venueName,
                trust: trustKeyOf(m.venueStatus),
                sport: pinSport(m),
                count: m.count,
                time: kickoffTime(m.next.startsAt, locale),
                day: dayLabel(m.next.startsAt),
              }))}
              closing={n.members.some((m) => closingSoon(m.next, props.now))}
              fits={n.members.some((m) => m.fitsLevel)}
              open={fanOpen && fan === n.id}
              phone={phone}
              onActivate={() => {
                const map = mapRef.current
                if (!map) return
                // Zoom in while that tells the places apart; one block fans out instead.
                const z = expansionZoom(n.members, map.getZoom(), MAP_ZOOM.max)
                if (z !== null && z < MAP_ZOOM.max) {
                  map.easeTo({ center: [n.location.lng, n.location.lat], zoom: z })
                } else {
                  setFan(n.id)
                }
              }}
              onClose={() => setFan(null)}
              onPick={(key) => {
                setFan(null)
                props.onSelect(key)
              }}
              onChip={setChip}
            />
          ),
          s.el,
          s.id,
        )
      })}
      {meEl && createPortal(<MeDot label={t('location.you')} />, meEl)}
      {phone && fanOpen && chip && (
        // Phones: the chip sits above the list sheet and the attribution, where a finger does
        // not cover it, inside the safe area.
        <div
          data-fan-chip
          style={{
            bottom: `calc(${props.controlsBottom + attribPx + 8}px + env(safe-area-inset-bottom, 0px))`,
          }}
          className="pointer-events-none absolute inset-x-0 z-10 flex justify-center pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(4.25rem,env(safe-area-inset-right))]"
        >
          <FanChip place={chip} />
        </div>
      )}
      {popupEl &&
        selected &&
        createPortal(
          <PinPopup
            pin={selected}
            now={props.now}
            sportLabel={sportLabel(selected.next.sport)}
            onClose={props.onPopupClose}
            onView={() => props.onPopupView(selected)}
          />,
          popupEl,
        )}
    </>
  )
}
