'use client'

import {
  Map as MapLibre,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useTranslations } from 'next-intl'
import { Icon } from '@/components/icons/Icon'
import {
  flatStyle,
  readFlatColors,
  waysData,
  type FlatColors,
  type FlatLand,
  type FlatWay,
} from '@/lib/flat-map'
import { ARCHIPELAGOS, nameIn } from '@/lib/islands'
import type { LatLng, MapBox } from '@/lib/map-box'

/*
 * The plain map of wards as a lazy island (ADR 0077): MapLibre with our own outlines and nothing from
 * another host. The page scrolls over it with one finger; two move the map.
 */

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href)

/** The drawings are made for about this size; closer they turn into corners. */
const MAX_ZOOM = 14

export type FlatMarker = {
  id: string
  at: LatLng
  node: ReactNode
  /** While it is dragged, and where it was let go. */
  onDrag?: (at: LatLng) => void
  onDrop?: (at: LatLng) => void
}

export type FlatMapProps = {
  label: string
  land: readonly FlatLand[]
  ways?: readonly FlatWay[]
  markers: readonly FlatMarker[]
  /** What to look at; the camera moves when `key` changes. */
  view: { key: string; box: MapBox }
  /** Room kept free of what matters, in pixels: a title or a card lies there. */
  padding: { top: number; right: number; bottom: number; left: number }
  onPick?: (at: LatLng) => void
  onFailed: () => void
}

type Slot = { el: HTMLElement; marker: Marker }

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export default function FlatMap(props: FlatMapProps) {
  const { land, ways, markers, view, padding } = props
  const t = useTranslations('WardMap')
  const locale = useLocale()
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibre | null>(null)
  const colors = useRef<FlatColors | null>(null)
  const slots = useRef(new Map<string, Slot>())
  const [ready, setReady] = useState(false)
  const [mounted, setMounted] = useState<ReadonlyMap<string, Slot>>(new Map())
  const live = useRef(props)
  live.current = props
  const words = useRef(t)
  words.current = t

  const restyle = () => {
    const el = container.current
    if (!el) return
    colors.current = readFlatColors(el)
    const { land, ways } = live.current
    mapRef.current?.setStyle(flatStyle(colors.current, land, ways ?? []))
  }
  const fit = (map: MapLibre, duration: number) => {
    const { box } = live.current.view
    const { clientWidth, clientHeight } = map.getContainer()
    const p = live.current.padding
    // A small screen has no room for all of it.
    const k = Math.min(
      1,
      (clientWidth * 0.7) / (p.left + p.right),
      (clientHeight * 0.7) / (p.top + p.bottom),
    )
    map.fitBounds(
      [
        [box.minLng, box.minLat],
        [box.maxLng, box.maxLat],
      ],
      {
        padding: { top: p.top * k, right: p.right * k, bottom: p.bottom * k, left: p.left * k },
        maxZoom: 13,
        duration: still() ? 0 : duration,
      },
    )
  }

  useEffect(() => {
    const el = container.current
    if (!el) return
    colors.current = readFlatColors(el)
    let map: MapLibre
    try {
      map = new MapLibre({
        container: el,
        style: flatStyle(colors.current, live.current.land, live.current.ways ?? []),
        minZoom: 4,
        maxZoom: MAX_ZOOM,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: false,
        cooperativeGestures: true,
        locale: {
          'CooperativeGesturesHandler.WindowsHelpText': words.current('scroll', { key: 'Ctrl' }),
          'CooperativeGesturesHandler.MacHelpText': words.current('scroll', { key: '\u2318' }),
          'CooperativeGesturesHandler.MobileHelpText': words.current('twoFingers'),
        },
      })
    } catch {
      live.current.onFailed()
      return
    }
    map.touchZoomRotate.disableRotation()
    map.getCanvas().setAttribute('aria-label', live.current.label)
    map.getCanvas().setAttribute('role', 'region')
    mapRef.current = map
    fit(map, 0)
    map.on('load', () => setReady(true))
    map.on('click', (e: MapMouseEvent) => {
      if (e.originalEvent.target === map.getCanvas())
        live.current.onPick?.({ lat: e.lngLat.lat, lng: e.lngLat.lng })
    })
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
  }, [])

  useEffect(() => {
    if (ready) restyle()
  }, [land, ready])
  // Alone, because it follows a finger.
  useEffect(() => {
    const source = mapRef.current?.getSource<GeoJSONSource>('ways')
    if (ready && colors.current) source?.setData(waysData(ways ?? [], colors.current))
  }, [ways, ready])

  // Our outlines lack Hoang Sa (ADR 0067): a name says what no shape can, and stands for both.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const names = ARCHIPELAGOS.map(({ at, name }) => {
      const element = document.createElement('div')
      element.className = 'flat-map-islands'
      element.textContent = nameIn(name, locale)
      const marker = new Marker({ element }).setLngLat(at).addTo(map)
      // Words, not a button named "Map marker".
      element.removeAttribute('aria-label')
      element.setAttribute('role', 'presentation')
      return marker
    })
    return () => names.forEach((m) => m.remove())
  }, [locale])

  const room = Object.values(padding).join()
  useEffect(() => {
    if (ready && mapRef.current) fit(mapRef.current, 700)
  }, [view.key, room, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const wanted = new Set(markers.map((m) => m.id))
    let changed = false
    for (const [id, s] of slots.current) {
      if (wanted.has(id)) continue
      s.marker.remove()
      slots.current.delete(id)
      changed = true
    }
    for (const m of markers) {
      const known = slots.current.get(m.id)
      if (known) {
        known.marker.setLngLat([m.at.lng, m.at.lat])
        continue
      }
      const el = document.createElement('div')
      // Its content says what it is; MapLibre would call it a button named "Map marker".
      el.setAttribute('role', 'presentation')
      const marker = new Marker({ element: el, draggable: Boolean(m.onDrop) })
        .setLngLat([m.at.lng, m.at.lat])
        .addTo(map)
      el.removeAttribute('aria-label')
      const now = () => {
        const { lat, lng } = marker.getLngLat()
        return { lat, lng }
      }
      const current = () => live.current.markers.find((x) => x.id === m.id)
      let dropped = 0
      marker.on('drag', () => current()?.onDrag?.(now()))
      marker.on('dragend', () => {
        dropped = Date.now()
        current()?.onDrop?.(now())
      })
      // Letting go of it is no press of the button in it.
      el.addEventListener(
        'click',
        (e) => {
          if (Date.now() - dropped < 300) {
            e.stopImmediatePropagation()
            e.preventDefault()
          }
        },
        true,
      )
      slots.current.set(m.id, { el, marker })
      changed = true
    }
    if (changed) setMounted(new Map(slots.current))
  }, [markers])

  return (
    <>
      <div ref={container} className="flat-map" />
      <div className="flat-map-zoom">
        {(['zoomIn', 'zoomOut'] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-label={t(id)}
            onClick={() => {
              const map = mapRef.current
              map?.easeTo({
                zoom: map.getZoom() + (id === 'zoomIn' ? 1 : -1),
                duration: still() ? 0 : 250,
              })
            }}
          >
            <Icon name={id === 'zoomIn' ? 'plus' : 'minus'} className="size-5" />
          </button>
        ))}
      </div>
      {markers.map((m) => {
        const slot = mounted.get(m.id)
        return slot && createPortal(m.node, slot.el, m.id)
      })}
    </>
  )
}
