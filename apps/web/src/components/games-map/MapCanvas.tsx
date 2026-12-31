'use client'

import { Map as MapLibre, Marker, setWorkerUrl, type MapMouseEvent } from 'maplibre-gl'
import { Icon } from '@/components/icons/Icon'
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
  markerBox,
  zoomStep as stepOf,
  type MapNode,
  type MarkerLook,
} from '@/lib/map-clusters'
import { buildMapStyle, keepImage, readMapColors, type MapOverlay } from '@/lib/map-style'
import type { DeckGame } from '@/lib/games-deck'
import { outlineOf } from '@/lib/area-outline'
import { besideEnd } from '@/lib/way-end'
import { trustKeyOf } from '@/components/match/parts'
import { ClusterMarker, FanChip, type FanPlace } from './ClusterMarker'
import type { ChosenArea } from './AreaPicker'
import { MapCredits } from './MapCredits'
import { MeDot, Pile, StartDot, VenuePin } from './Pins'
import type { Way } from './TripPanel'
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
/** The side panel floating over a desktop's map (styles/map-areas.css). */
const PANEL_PX = 440
/** The line of credits, which the phone's fan chip sits above. */
const CREDITS_PX = 20
/** Zoomed in this much past the first view, the way back to it shows. */
const WHOLE_AFTER = 0.75

/** Where the map should look: one place, or a frame around several. */
type Camera = { key: string } & ({ at: LatLng } | { box: MapBox })

const around = (at: LatLng[]): MapBox => ({
  minLat: Math.min(...at.map((p) => p.lat)),
  minLng: Math.min(...at.map((p) => p.lng)),
  maxLat: Math.max(...at.map((p) => p.lat)),
  maxLng: Math.max(...at.map((p) => p.lng)),
})

/** One place at street level, several in one frame, nothing: the view stays (or comes back). */
function cameraFor(at: MapPin[]): Camera | null {
  const [first, ...rest] = at
  if (!first) return null
  if (rest.length === 0) return { key: first.key, at: first.location }
  const box = around(at.map((p) => p.location))
  return { key: Object.values(box).join(), box }
}

/** The whole way in one frame; its two ends while there is no line, or the pitch alone. */
function cameraOnTrip({ id, at }: DeckGame, way: Way | null): Camera | null {
  if (!at) return null
  if (!way?.answered) return { key: `to:${id}`, at }
  const line = way.line?.map(([lng, lat]) => ({ lat, lng })) ?? []
  const from = `${way.from.lat},${way.from.lng}`
  return { key: `way:${id}:${from}:${line.length}`, box: around([at, way.from, ...line]) }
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
  /** The chosen area: framed, with its border drawn and the rest dimmed (ADR 0067). */
  area: ChosenArea | null
  /** The game the map shows the way to, and the way once it is known. */
  trip: DeckGame | null
  way: Way | null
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
  const { phone, area, trip, way } = props
  // On a desktop the panel floats over the map's right side; the camera looks beside it.
  const floats = !phone && (area !== null || trip !== null)
  const sides = SIDES[phone ? 'phone' : 'desktop']
  const right = sides.right + (floats ? PANEL_PX : 0)
  // What is drawn on the base map; the style is built again from it, and MapLibre applies the change.
  const overlay = useRef<MapOverlay>({})
  const restyle = () => {
    const el = container.current
    if (el)
      mapRef.current?.setStyle(
        buildMapStyle(readMapColors(el), { locale: localeRef.current, ...overlay.current }),
      )
  }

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
        // Our own line of credits (MapCredits) instead of a button over the map.
        attributionControl: false,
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
      left: sides.left,
      right,
      bottom: live.current.paddingBottom,
    })
    map.fitBounds(
      [
        [start.minLng, start.minLat],
        [start.maxLng, start.maxLat],
      ],
      { padding: 0, duration: 0 },
    )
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
    map.on('moveend', (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) moved.current = true
      emit(Boolean(e.originalEvent))
    })
    map.on('zoomend', () => setZoom(map.getZoom()))
    // A fan belongs to one view: any move or zoom folds it back.
    map.on('movestart', () => setFan(null))
    map.on('click', (e: MapMouseEvent) => {
      if (e.originalEvent.target !== map.getCanvas()) return
      setFan(null)
    })

    // Follow the theme: rebuild the style from the tokens when <html class> changes.
    const observer = new MutationObserver(restyle)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

    const placed = slots.current
    return () => {
      observer.disconnect()
      for (const s of placed.values()) s.marker.remove()
      placed.clear()
      map.remove()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once; later props come through refs
  }, [])

  useEffect(() => {
    // A number, not an object: setPadding fires a move, and a move re-renders the shell.
    mapRef.current?.setPadding({
      top: props.paddingTop,
      left: sides.left,
      right,
      bottom: props.paddingBottom,
    })
  }, [props.paddingTop, props.paddingBottom, sides.left, right, ready])

  // The chosen area's border, once it has come; until then, and without one, the plain map.
  // The way has the map to itself.
  const outlined = area?.frame && !trip ? area.code : null
  const version = area?.version
  useEffect(() => {
    if (!ready) return
    let here = true
    overlay.current.area = null
    if (outlined)
      void outlineOf(outlined, version!).then((shape) => {
        if (!here || !shape) return
        overlay.current.area = shape
        restyle()
      })
    restyle()
    return () => {
      here = false
    }
  }, [outlined, version, ready])
  const line = way?.line ?? null
  useEffect(() => {
    if (!ready) return
    overlay.current.line = line
    restyle()
  }, [line, ready])

  // Frame the area, and again when the sheet moves, unless the player has moved the map since.
  const framed = useRef<string | null>(null)
  const moved = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !area?.frame) {
      framed.current = null
      return
    }
    const first = framed.current !== area.code
    if (props.trip || props.lookAt.length > 0 || (!first && moved.current)) return
    framed.current = area.code
    moved.current = false
    before.current = null
    fit(map, area.frame, props.covered, first ? 900 : 500)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the area and the sheet only
  }, [area?.code, ready, props.covered, right])

  const fitRef = useRef<typeof fit>(undefined!)
  useEffect(() => {
    fitRef.current = fit
  })

  /** A box in the room left by the search field, the sheet and the side panel. */
  const fit = (map: MapLibre, b: MapBox, covered: number, duration: number, maxZoom?: number) => {
    // The panel's coming and going changes the map's width; know it before looking.
    map.resize()
    const { clientHeight } = map.getContainer()
    map.fitBounds(
      [
        [b.minLng, b.minLat],
        [b.maxLng, b.maxLat],
      ],
      {
        padding: {
          top: 0,
          right: 0,
          left: 0,
          // Over the sheet and the credits (a way has them on top), with room for a ball's words.
          bottom: props.phone
            ? Math.max(
                0,
                Math.min(covered, clientHeight * 0.62) +
                  (props.trip ? 44 : 68) -
                  props.paddingBottom,
              )
            : 0,
        },
        // Left out, not undefined: that would hide MapLibre's own limit and give no zoom at all.
        ...(maxZoom !== undefined && { maxZoom }),
        duration,
      },
    )
  }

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
        const { area: whole, covered } = live.current
        if (whole?.frame && mapRef.current)
          return fitRef.current(mapRef.current, whole.frame, covered, 900)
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
  // The city's name and the others give way to the markers.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    overlay.current.keep = nodes.map((n) => {
      const [sports, total] =
        n.kind === 'pin' ? [n.pin.sports.length, n.pin.count] : [n.sports.length, n.total]
      const { w, h } = markerBox(sports, total, look, n.id === namedKey)
      const size: [number, number] = [Math.ceil(w), Math.ceil(h)]
      const image = keepImage(size)
      // Before the style names it: a tile that misses an image does not ask again.
      if (!map.hasImage(image.id)) map.addImage(image.id, image.data)
      return { at: [n.location.lng, n.location.lat], image: image.id }
    })
    restyle()
  }, [nodes, look, namedKey, ready])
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
  const start = way?.from ?? props.me
  const startLat = start?.lat
  const startLng = start?.lng
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || startLat === undefined || startLng === undefined) return
    const el = document.createElement('div')
    const marker = new Marker({ element: el }).setLngLat([startLng, startLat]).addTo(map)
    setMeEl(el)
    return () => {
      marker.remove()
      setMeEl(null)
    }
  }, [startLat, startLng, ready])

  // Where the way leads: the sport's ball on the pitch, over the line's end.
  const [endEl, setEndEl] = useState<HTMLElement | null>(null)
  const endMarker = useRef<Marker | null>(null)
  const end = trip?.at
  const endLat = end?.lat
  const endLng = end?.lng
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || endLat === undefined || endLng === undefined) return
    const el = document.createElement('div')
    el.style.zIndex = '3'
    const marker = new Marker({ element: el, anchor: 'center' })
      .setLngLat([endLng, endLat])
      .addTo(map)
    endMarker.current = marker
    setEndEl(el)
    return () => {
      endMarker.current = null
      marker.remove()
      setEndEl(null)
    }
  }, [endLat, endLng, ready])
  // Beside the way's end, so the last stretch can be seen; again whenever the view has settled.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !line || endLat === undefined || endLng === undefined) return
    const place = () => {
      const { w, h } = markerBox(1, 1, { phone, unit: 0 })
      const root = map.getContainer().getBoundingClientRect()
      const boxOn = (e: Element) => {
        const b = e.getBoundingClientRect()
        const [left, top] = [b.left - root.left, b.top - root.top]
        return { left, top, right: left + b.width, bottom: top + b.height }
      }
      const over = [...document.querySelectorAll('.trip-back, .trip-card, .map-credit')].map(boxOn)
      const room = { left: 0, top: 0, right: root.width, bottom: root.height }
      const points = line.map((p) => map.project(p))
      endMarker.current?.setOffset(
        besideEnd(points, map.project([endLng, endLat]), { w, h }, room, over),
      )
    }
    place()
    map.on('moveend', place)
    return () => {
      map.off('moveend', place)
    }
  }, [line, endLat, endLng, endEl, phone])

  // Look where the list looks: fly to the chosen place, and back when the list goes back.
  const camera = trip ? cameraOnTrip(trip, way) : cameraFor(props.lookAt)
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
    // The way's own panel stands in for the sheet; it is there before its line is.
    const panel = phone && trip ? document.querySelector<HTMLElement>('.trip-card') : null
    const covered = Math.min(panel?.offsetHeight ?? props.covered, clientHeight * 0.62)
    const under = phone ? covered - props.paddingBottom + PHONE_STATUS_PX : 0
    if ('at' in camera) {
      map.flyTo({
        center: [camera.at.lng, camera.at.lat],
        zoom: STREET_ZOOM,
        offset: [0, -under / 2],
        duration: 1300,
      })
    } else {
      fit(map, camera.box, covered, 1300, FRAME_ZOOM)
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
              'plus',
              () => mapRef.current?.easeTo({ zoom: mapRef.current.getZoom() + 1 }),
            ],
            [
              t('controls.zoomOut'),
              'minus',
              () => mapRef.current?.easeTo({ zoom: mapRef.current.getZoom() - 1 }),
            ],
            [t('controls.locate'), 'nearMe', props.onLocate],
          ] as const
        ).map(([label, icon, run]) => (
          <button key={label} type="button" aria-label={label} onClick={run}>
            <Icon name={icon} className="size-5" />
          </button>
        ))}
      </div>
      {/* On a phone the list's "Back" is the way out while a place is chosen. */}
      {zoomedIn && !trip && !(phone && camera) && (
        <button
          type="button"
          onClick={props.onWhole}
          style={phone ? { bottom: props.controlsBottom } : undefined}
          className="btn btn-secondary map-whole absolute left-3 z-10 min-h-11 px-4 text-[0.9375rem] shadow-float lg:left-auto lg:right-5 lg:top-5"
        >
          <Icon name="expand" className="size-[1.125rem]" />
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
      {meEl &&
        createPortal(
          way?.area ? (
            <StartDot label={t('trip.start', { area: way.area })} />
          ) : (
            <MeDot label={t('location.you')} />
          ),
          meEl,
        )}
      {endEl &&
        trip &&
        createPortal(
          <span role="img" aria-label={`${trip.plain.venue}, ${trip.time}`} className="map-marker">
            <Pile
              sports={[{ sport: trip.sport, count: 1 }]}
              total={1}
              label={trip.time}
              look={look}
            />
          </span>,
          endEl,
        )}
      {/* Under the markers, in the map's own layer: nothing lies over a pin or its words. */}
      {ready && mapRef.current && createPortal(<MapCredits />, mapRef.current.getCanvasContainer())}
      {phone && fanOpen && chip && (
        // Phones: the chip sits above the list sheet and the attribution, where a finger does
        // not cover it, inside the safe area.
        <div
          data-fan-chip
          style={{
            bottom: `calc(${props.controlsBottom + CREDITS_PX + 8}px + env(safe-area-inset-bottom, 0px))`,
          }}
          className="pointer-events-none absolute inset-x-0 z-10 flex justify-center pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(4.25rem,env(safe-area-inset-right))]"
        >
          <FanChip place={chip} />
        </div>
      )}
    </>
  )
}
