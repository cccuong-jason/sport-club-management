'use client'

import { LocateFixed } from 'lucide-react'
import { AttributionControl, Map as MapLibre, Marker, setWorkerUrl } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import { Link } from '@/i18n/routing'
import type { Point } from '@/lib/distance'
import { MAP_ZOOM } from '@/lib/games-map'
import { frameOf, placesOf } from '@/lib/home-map'
import { buildMapStyle, readMapColors } from '@/lib/map-style'
import { askPosition, type Refusal } from '@/lib/viewer-position'
import '@/styles/home-map.css'

/*
 * Home's live map (ADR 0059): the chosen day's games around the player, on the Games page's map
 * stack and colours (ADR 0055). A ball and a time for each pitch, one game's card on the map, a
 * row of balls to pick a sport. One finger or the wheel scrolls the page; two fingers (or Ctrl)
 * move the map. Crowded places are the Games page's job (its clusters).
 */

setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href)

type MapGame = {
  id: string
  sport: string
  time: string
  venue: string
  at: Point | null
  pick: ReactNode
}

export type AroundMapProps = {
  /** The chosen day's key: another day frames the map again. */
  day: string
  games: MapGame[]
  sports: { id: string; label: string }[]
  centre: Point
  me: Point | null
  /** The chosen day in words. */
  dayName: string
  postHref: string | null
}

/** Close enough to read the streets around one pitch. */
const STREET_ZOOM = 15.6

const placedOnly = (g: MapGame): g is MapGame & { at: Point } => g.at !== null

/** Room for the button above, and for the game's card beside (or, on a phone, below) the pins. */
const padding = (phone: boolean) =>
  phone
    ? { top: 160, bottom: 430, left: 46, right: 46 }
    : { top: 130, bottom: 70, left: 400, right: 90 }

export default function AroundMap({
  day,
  games,
  sports,
  centre,
  me,
  dayName,
  postHref,
}: AroundMapProps) {
  const t = useTranslations('Home.map')
  const tMap = useTranslations('GamesMap')
  const locale = useLocale()
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibre | null>(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sport, setSport] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  /** The view to go back to while the map is close to one pitch. */
  const [before, setBefore] = useState<{ center: Point; zoom: number } | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [pins, setPins] = useState<{ key: string; el: HTMLElement }[]>([])

  const placed = useMemo(() => games.filter(placedOnly), [games])
  const places = useMemo(
    () => placesOf(sport ? placed.filter((g) => g.sport === sport) : placed),
    [placed, sport],
  )
  const place = places.find((p) => p.key === picked) ?? places[0] ?? null
  const game = place?.games[0] ?? null
  const start = useRef({ centre, me, placed, locale, t, label: t('label') })

  useEffect(() => {
    const el = box.current
    if (!el) return
    const { centre, me, placed, locale, t, label } = start.current
    const phone = el.clientWidth <= 760
    const { sw, ne } = frameOf(centre, me, placed)
    const style = () => buildMapStyle(readMapColors(el), { locale })
    let map: MapLibre
    try {
      map = new MapLibre({
        container: el,
        style: style(),
        bounds: [
          [sw.lng, sw.lat],
          [ne.lng, ne.lat],
        ],
        fitBoundsOptions: { padding: padding(phone), maxZoom: 13.5 },
        minZoom: MAP_ZOOM.min,
        maxZoom: MAP_ZOOM.max,
        dragRotate: false,
        pitchWithRotate: false,
        cooperativeGestures: true,
        attributionControl: false,
        locale: {
          'CooperativeGesturesHandler.WindowsHelpText': t('gestureKeys'),
          'CooperativeGesturesHandler.MacHelpText': t('gestureMac'),
          'CooperativeGesturesHandler.MobileHelpText': t('gestureTouch'),
        },
      })
    } catch {
      setFailed(true)
      return
    }
    // On a phone the game's card covers the bottom: the credits stay in sight at the top.
    map.addControl(new AttributionControl({ compact: true }), phone ? 'top-left' : 'bottom-right')
    map.touchZoomRotate.disableRotation()
    map.getCanvas().setAttribute('aria-label', label)
    map.getCanvas().setAttribute('role', 'region')
    mapRef.current = map
    setReady(true)
    // Follow the theme: rebuild the style from the tokens when <html class> changes.
    const observer = new MutationObserver(() => map.setStyle(style()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      observer.disconnect()
      map.remove()
      mapRef.current = null
    }
  }, [])

  // One MapLibre marker per pitch; React draws into each marker's element.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const markers = places.map(({ key, at }) => {
      const el = document.createElement('div')
      return {
        key,
        el,
        marker: new Marker({ element: el, anchor: 'bottom' }).setLngLat(at).addTo(map),
      }
    })
    setPins(markers.map(({ key, el }) => ({ key, el })))
    return () => markers.forEach(({ marker }) => marker.remove())
  }, [places, ready])

  useEffect(() => {
    for (const { key, el } of pins) el.style.zIndex = key === place?.key ? '2' : '1'
  }, [pins, place])

  // Another day, or the position arriving: frame the games again. A refresh of the same day (a
  // join, say) leaves the view where the player put it.
  const now = useRef({ centre, me, placed })
  now.current = { centre, me, placed }
  const framed = useRef(`${day} ${me !== null}`)
  useEffect(() => {
    const map = mapRef.current
    const view = `${day} ${me !== null}`
    if (!map || framed.current === view) return
    framed.current = view
    setPicked(null)
    setBefore(null)
    const { sw, ne } = frameOf(now.current.centre, now.current.me, now.current.placed)
    map.fitBounds(
      [
        [sw.lng, sw.lat],
        [ne.lng, ne.lat],
      ],
      { padding: padding(map.getContainer().clientWidth <= 760), maxZoom: 13.5 },
    )
  }, [day, me])

  /** To exactly this pitch, at street zoom; the first flight remembers where it left from. */
  const flyTo = (key: string, at: Point) => {
    const map = mapRef.current
    setPicked(key)
    if (!map) return
    const { lng, lat } = map.getCenter()
    setBefore((b) => b ?? { center: { lng, lat }, zoom: map.getZoom() })
    // MapLibre jumps instead of flying under reduced motion.
    // On a phone the card covers the lower half: the pitch lands above it.
    const phone = map.getContainer().clientWidth <= 760
    map.flyTo({ center: at, zoom: STREET_ZOOM, duration: 1400, offset: [0, phone ? -110 : 0] })
  }
  const goBack = () => {
    if (before) mapRef.current?.flyTo({ ...before, duration: 1000 })
    setBefore(null)
  }

  // The player's approximate position.
  const you = tMap('location.you')
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !me) return
    const el = document.createElement('div')
    el.className = 'around-me'
    el.setAttribute('role', 'img')
    el.setAttribute('aria-label', you)
    const marker = new Marker({ element: el }).setLngLat(me).addTo(map)
    return () => void marker.remove()
  }, [me, ready, you])

  const filter = (id: string | null, label: string) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={sport === id}
      onClick={() => {
        setSport(id)
        setPicked(null)
        goBack()
      }}
      className="around-sport"
    >
      {id && <SportBall sport={id} size={56} />}
      <span>{label}</span>
    </button>
  )

  if (failed) return <p className="rounded-card bg-surface p-6">{tMap('mapUnavailable')}</p>
  return (
    <>
      <div role="group" aria-label={t('sports')} className="around-sports">
        {filter(null, t('all'))}
        {sports.map((s) => filter(s.id, s.label))}
      </div>
      <div className="around-map">
        <div className="absolute inset-0">
          <div ref={box} className="h-full w-full" />
        </div>
        <Link href="/games" className="btn btn-light around-open">
          {t('open')}
        </Link>
        {before && (
          <button
            type="button"
            onClick={() => {
              goBack()
              // The button goes away; the keyboard stays on the game it was at.
              box.current?.querySelector<HTMLElement>('.around-pin[aria-pressed=true]')?.focus()
            }}
            className="btn btn-light around-back"
          >
            {t('back')}
          </button>
        )}
        {!me && !before && (
          <button
            type="button"
            aria-label={tMap('controls.locate')}
            onClick={() =>
              void askPosition().then((r) => setRefusal(typeof r === 'string' ? r : null))
            }
            className="btn btn-light around-locate"
          >
            <LocateFixed aria-hidden className="size-5" />
          </button>
        )}
        <div role="region" aria-label={t('picked')} className="around-pick">
          {refusal && (
            <p role="alert" className="mb-2 rounded-lg bg-surface px-4 py-3 text-sm">
              {tMap(`location.${refusal}`)}
            </p>
          )}
          {game && place ? (
            <div key={game.id} className="around-pop">
              {game.pick}
              {place.games.length > 1 && (
                <Link href="/games" className="around-more">
                  {t('here', { count: place.games.length - 1 })}
                </Link>
              )}
            </div>
          ) : (
            <div key={sport} style={sportStyle(sport)} className="match-pick around-pop">
              <SportBall sport={sport} size={122} />
              <h3 className="pr-28 text-lg font-semibold">{t('noneTitle')}</h3>
              <p className="mb-4 mt-1 pr-28 text-sm">
                {sport
                  ? t('noneSport', { sport: sports.find((s) => s.id === sport)?.label ?? sport })
                  : t('none', { day: dayName })}
              </p>
              {postHref && (
                <Link href={postHref} className="btn btn-tone w-full !justify-center">
                  {t('post')}
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
      {pins.map(({ key, el }) => {
        const p = places.find((x) => x.key === key)
        const next = p?.games[0]
        if (!p || !next) return null
        return createPortal(
          <button
            type="button"
            aria-pressed={key === place?.key}
            aria-label={tMap('pin.label', {
              venue: next.venue,
              count: p.games.length,
              when: next.time,
            })}
            onClick={() => flyTo(key, p.at)}
            className="around-pin"
          >
            <SportBall sport={next.sport} size={58} />
            <b>{before && key === place?.key ? next.venue : next.time}</b>
          </button>,
          el,
          key,
        )
      })}
    </>
  )
}
