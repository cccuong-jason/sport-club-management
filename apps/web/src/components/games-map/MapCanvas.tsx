'use client'

import { Map as MapLibre, Marker, setWorkerUrl, type MapMouseEvent } from 'maplibre-gl'
import { Expand, Locate, Minus, Plus } from 'lucide-react'
import 'maplibre-gl/dist/maplibre-gl.css'
import '@/styles/games-map.css'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useTranslations } from 'next-intl'
import {
  closingSoon,
  MAP_ZOOM,
  pinSport,
  type LatLng,
  type MapBox,
  type MapPin,
} from '@/lib/games-map'
import {
  clusterPins,
  expansionZoom,
  zoomStep as stepOf,
  type MapNode,
  type MarkerLook,
} from '@/lib/map-clusters'
import { buildMapStyle, readMapColors } from '@/lib/map-style'
import { trustKeyOf } from '@/components/match/parts'
import { ClusterMarker, FanChip, type FanPlace } from './ClusterMarker'
import { MeDot, VenuePin } from './Pins'
import { kickoffTime, weekdayDate, whenKey } from './time'

/*
 * The map island (ADR 0055), loaded lazily by the Games page only: MapLibre GL JS on OpenFreeMap
 * vector tiles in our own token colours. Markers and the player's dot are
 * React elements portalled into MapLibre markers, so they are real buttons with labels.
 */

// The worker ships as its own file next to the main module; webpack emits it as an asset.
setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href)

/** Close enough to see the streets around a chosen place. */
const STREET_ZOOM = 16
/** The strip under a phone's search field for the status, empty while games are browsed. */
const PHONE_STATUS_PX = 88
/** The closest a sport's places are framed. */
const FRAME_ZOOM = 15.5
/** Kept clear at the sides: half a marker, and on the right the zoom buttons too. */
const SIDES = { phone: { left: 40, right: 72 }, desktop: { left: 56, right: 100 } } as const
/** Zoomed in this much past the first view, the way back to it shows. */
const WHOLE_AFTER = 0.75

/** Where the map should look: one place, or a frame around several. */
type Camera = { key: string } & ({ at: LatLng } | { box: MapBox })

/** One place at street level, several in one frame, nothing: the view stays (or comes back). */
function cameraFor(at: MapPin[]): Camera | null {
  const [first, ...rest] = at
  if (!first) return null
  if (rest.length === 0) return { key: first.key, at: first.location }
  const lats = at.map((p) => p.location.lat)
  const lngs = at.map((p) => p.location.lng)
  const box = {
    minLat: Math.min(...lats),
    minLng: Math.min(...lngs),
    maxLat: Math.max(...lats),
    maxLng: Math.max(...lngs),
  }
  return { key: Object.values(box).join(), box }
}

export type MapHandle = {
  zoomBy(delta: number): void
  flyTo(centre: LatLng, zoom?: number): void
  /** Back to the box the map opened on. */
  fitHome(): void
}

export type MapMove = { view: MapBox; zoom: number; byUser: boolean }

export type MapCanvasProps = {
  handleRef: Ref<MapHandle>
  /** The box the map opens on. */
  initialBox: MapBox
  pins: MapPin[]
  me: LatLng | null
  selectedKey: string | null
  phone: boolean
  /** Map space under the list sheet (phones) or the date strip, kept clear of markers. */
  paddingBottom: number
  /** The places to look at, one or several; back to none returns to the view before it. */
  lookAt: MapPin[]
  /** The sheet's height now (phones): what the camera looks at is kept above it. */
  covered: number
  /** Map space under the search field and (phones) the status: pins are framed below it. */
  paddingTop: number
  now: Date
  onMove: (m: MapMove) => void
  onSelect: (key: string) => void
  onFailed: () => void
  /** Zoom and "near me" buttons, drawn with the map (they need it). */
  controlsBottom: number
  onLocate: () => void
  /** "Whole area": the way back to the first view. */
  onWhole: () => void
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
  const mapRef = useRef<MapLibre | null>(null)
  const slots = useRef(new Map<string, Slot>())
  const live = useRef(props)
  live.current = props
  const t = useTranslations('GamesMap')
  const locale = useLocale()
  const localeRef = useRef(locale)
  localeRef.current = locale
  const label = t('mapLabel')
  const labelRef = useRef(label)
  labelRef.current = label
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
  const [hoverKey, setHover] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  // The view to come back to when nothing is chosen any more.
  const before = useRef<{ center: [number, number]; zoom: number } | null>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [mounted, setMounted] = useState<Slot[]>([])
  const [homeZoom, setHomeZoom] = useState<number | null>(null)
  const [meEl, setMeEl] = useState<HTMLElement | null>(null)
  // The cluster fanned out (one block of places), and on phones the place its chip shows.
  const [fan, setFan] = useState<string | null>(null)
  const [chip, setChip] = useState<FanPlace | null>(null)
  const { phone } = props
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
      ...SIDES[live.current.phone ? 'phone' : 'desktop'],
      bottom: live.current.paddingBottom,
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
      setHomeZoom(map.getZoom())
      emit(false)
    })
    map.on('moveend', (e: { originalEvent?: unknown }) => emit(Boolean(e.originalEvent)))
    map.on('zoomend', () => setZoom(map.getZoom()))
    // A fan belongs to one view: any move or zoom folds it back.
    map.on('movestart', () => setFan(null))
    map.on('click', (e: MapMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas()) return
      setFan(null)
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
      ...SIDES[phone ? 'phone' : 'desktop'],
      bottom: props.paddingBottom,
    })
  }, [props.paddingTop, props.paddingBottom, phone, ready])

  useImperativeHandle(
    props.handleRef,
    () => ({
      zoomBy: (delta) => {
        const map = mapRef.current
        if (map) map.easeTo({ zoom: map.getZoom() + delta })
      },
      flyTo: (centre, z) => {
        before.current = null
        mapRef.current?.flyTo({ center: [centre.lng, centre.lat], zoom: z, maxDuration: 2500 })
      },
      fitHome: () => {
        before.current = null
        const b = live.current.initialBox
        mapRef.current?.fitBounds(
          [
            [b.minLng, b.minLat],
            [b.maxLng, b.maxLat],
          ],
          { padding: 0 },
        )
      },
    }),
    [],
  )

  // Pins and clusters for the current zoom (clusters do not depend on panning).
  const zoomStep = zoom === null ? null : stepOf(zoom)
  // The label's unit ("games"), measured on this language's own words.
  const unit = t('cluster.games', { count: 9 }).length - 2
  const named = props.pins.find((p) => p.key === props.selectedKey) ?? null
  const namedKey = named?.key
  const letters = named?.venueName.length ?? 0
  const look = useMemo<MarkerLook>(
    () => ({ phone, unit, ...(namedKey && { named: { key: namedKey, letters } }) }),
    [phone, unit, namedKey, letters],
  )
  const nodes = useMemo<MapNode<MapPin>[]>(
    () => (zoomStep === null ? [] : clusterPins(props.pins, zoomStep, look)),
    [props.pins, zoomStep, look],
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
      const marker = new Marker({ element: el, anchor: 'center' }).setLngLat(lngLat).addTo(map)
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
      const active = s.id === hoverKey || s.id === props.selectedKey
      s.el.style.zIndex = s.id === fan ? '4' : active ? '3' : s.id.startsWith('c:') ? '1' : '2'
    }
  }, [mounted, hoverKey, props.selectedKey, fan])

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

  // The credits fold behind their button once a place is chosen or a phone's sheet is up (they ride
  // on top of it), so they never lie over a marker.
  const fold = props.lookAt.length > 0 || (phone && props.covered > props.paddingBottom)
  useEffect(() => {
    if (ready && fold)
      container.current
        ?.querySelector('.maplibregl-ctrl-attrib')
        ?.classList.remove('maplibregl-compact-show')
  }, [ready, fold])

  // Look where the list looks: fly to the chosen place, and back when the list goes back.
  const camera = cameraFor(props.lookAt)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (!camera) {
      const back = before.current
      before.current = null
      if (back) map.flyTo({ ...back, duration: 900 })
      return
    }
    before.current ??= { center: map.getCenter().toArray(), zoom: map.getZoom() }
    // A phone's sheet is up: the middle of what is left between the search field and the sheet.
    const { clientHeight } = map.getContainer()
    const covered = Math.min(props.covered, clientHeight * 0.62)
    const under = phone ? covered - props.paddingBottom + PHONE_STATUS_PX : 0
    if ('at' in camera) {
      map.flyTo({
        center: [camera.at.lng, camera.at.lat],
        zoom: STREET_ZOOM,
        offset: [0, -under / 2],
        duration: 1300,
      })
    } else {
      const { box } = camera
      map.fitBounds(
        [
          [box.minLng, box.minLat],
          [box.maxLng, box.maxLat],
        ],
        {
          padding: {
            top: 0,
            right: 0,
            left: 0,
            bottom: Math.max(0, covered - props.paddingBottom),
          },
          maxZoom: FRAME_ZOOM,
          duration: 1300,
        },
      )
    }
    // Only when another place is chosen or the sheet moves, not on every pins refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera?.key, ready, props.covered])

  const zoomedIn = homeZoom !== null && zoom !== null && zoom > homeZoom + WHOLE_AFTER
  const markerText = (count: number, startsAt: string) =>
    count === 1 ? kickoffTime(startsAt, locale) : t('cluster.games', { count })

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
        className="map-controls absolute right-3 z-10 lg:right-5"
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
          <button key={label} type="button" aria-label={label} onClick={run}>
            <Icon aria-hidden className="size-5" />
          </button>
        ))}
      </div>
      {/* On a phone the list's "Back" is the way out while a place is chosen. */}
      {zoomedIn && !(phone && camera) && (
        <button
          type="button"
          onClick={props.onWhole}
          style={phone ? { bottom: props.controlsBottom } : undefined}
          className="btn btn-light absolute left-3 z-10 min-h-11 px-4 text-[0.9375rem] shadow-float lg:left-auto lg:right-5 lg:top-5"
        >
          <Expand aria-hidden className="size-[1.125rem]" />
          {t('whole')}
        </button>
      )}
      {mounted.map((s) => {
        const n = byId.get(s.id)
        if (!n) return null
        return createPortal(
          n.kind === 'pin' ? (
            <VenuePin
              pin={n.pin}
              label={pinLabel(n.pin)}
              text={
                n.id === namedKey ? n.pin.venueName : markerText(n.pin.count, n.pin.next.startsAt)
              }
              named={n.id === namedKey}
              look={look}
              active={n.id === hoverKey || n.id === props.selectedKey}
              onSelect={() => props.onSelect(n.id)}
              onHover={(on) => setHover(on ? n.id : null)}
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
                text: markerText(m.count, m.next.startsAt),
                time: kickoffTime(m.next.startsAt, locale),
                day: dayLabel(m.next.startsAt),
              }))}
              text={
                named && n.members.includes(named)
                  ? named.venueName
                  : t('cluster.games', { count: n.total })
              }
              named={named !== null && n.members.includes(named)}
              look={look}
              open={fanOpen && fan === n.id}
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
    </>
  )
}
