'use client'

import { Map as MapLibre, setWorkerUrl } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import '@/styles/games-map.css'
import { useLocale } from 'next-intl'
import { useEffect, useRef } from 'react'
import { MapBall } from '@/components/games-map/MapBall'
import { MAP_ZOOM } from '@/lib/map-box'
import { buildMapStyle, readMapColors } from '@/lib/map-style'

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href)

export default function VenueMapCanvas({
  lat,
  lng,
  sport,
}: {
  lat: number
  lng: number
  sport: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const locale = useLocale()
  useEffect(() => {
    const el = box.current
    if (!el) return
    const style = () => buildMapStyle(readMapColors(el), { locale })
    let map: MapLibre
    try {
      map = new MapLibre({
        container: el,
        style: style(),
        center: [lng, lat],
        zoom: MAP_ZOOM.place - 0.5,
        interactive: false,
        attributionControl: { compact: true },
      })
    } catch {
      // No WebGL: the address and the directions link still stand.
      return
    }
    map.getCanvas().setAttribute('aria-hidden', 'true')
    // The credits start folded behind their button: the picture is small.
    map.once('load', () =>
      el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'),
    )
    const theme = new MutationObserver(() => map.setStyle(style()))
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      theme.disconnect()
      map.remove()
    }
  }, [lat, lng, locale])
  return (
    <>
      <div ref={box} className="scm-map size-full" />
      <MapBall sport={sport} />
    </>
  )
}
