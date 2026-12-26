'use client'

import type { GameAmenity, RouteInput, RouteProblemCode, RouteView } from '@scm/contract'
import { useLocale, useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { still } from '@/components/art/draw'
import { bibs } from '@/components/art/things/bibs'
import { bottle } from '@/components/art/things/bottle'
import { motorbike } from '@/components/art/things/motorbike'
import { roof } from '@/components/art/things/roof'
import { shower } from '@/components/art/things/shower'
import { Drawn } from '@/components/art/Drawn'
import { Icon } from '@/components/icons/Icon'
import { sportStyle } from '@/components/sport-art/SportArt'
import { formatKm, formatKmNumber, roundedPosition } from '@/lib/distance'
import { intlLocale } from '@/lib/format'
import type { DeckGame } from '@/lib/games-deck'
import type { LatLng } from '@/lib/map-box'
import { askPosition, useOrigin } from '@/lib/viewer-position'
import { directionsUrl } from '@/lib/week'
import type { ChosenArea } from './AreaPicker'

/*
 * The way to a pitch (ADR 0067), over the list: how far, the main roads, and what the organiser said
 * is there. It starts from the player's rounded position when they shared it, else from the middle of
 * the area they picked, and says which. The position goes to our own server in the request's body,
 * for this answer only; Google Maps gets the pitch and nothing about the player.
 */

/** What the map draws: from where, and the line once it is known. */
export type Way = {
  from: LatLng
  /** The area it starts from the middle of; null from the player's own position. */
  area: string | null
  line: RouteView['line'] | null
  /** The panel has its answer, so its height no longer changes. */
  answered: boolean
}

type Answer = RouteView | 'loading' | 'noRouter' | 'noRoute'

const destination = (game: DeckGame, shareToken?: string): RouteInput['to'] | null =>
  game.kind === 'game'
    ? { kind: 'game', id: game.id, ...(shareToken && { shareToken }) }
    : game.venueId
      ? { kind: 'venue', id: game.venueId }
      : null

async function ask(input: RouteInput, signal: AbortSignal): Promise<Answer> {
  const res = await fetch('/api/map/routes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  })
  if (res.ok) return (await res.json()) as RouteView
  const { code } = (await res.json().catch(() => ({}))) as { code?: RouteProblemCode }
  return code === 'no_route' ? 'noRoute' : 'noRouter'
}

/** The one arrow, turned the way the road is entered. */
const TURN = {
  straight: ['back', 'rotate-90'],
  right: ['turn', ''],
  left: ['turn', '-scale-x-100'],
  back: ['back', '-rotate-90'],
} as const

/** The page itself was opened on a link to the way: nobody has tapped "Directions" here. */
const openedByLink = () => {
  const [page] = performance.getEntriesByType('navigation')
  return [page?.name, location.href].every((u) => u && new URL(u).searchParams.has('to'))
}

/** Never "0,0 km" for a road that is there. */
const road = (metres: number) => Math.max(0.1, metres / 1000)

export default function TripPanel({
  game,
  shareToken,
  area,
  onWay,
  onBack,
  onPicker,
}: {
  game: DeckGame
  shareToken?: string
  area: ChosenArea | null
  onWay: (way: Way | null) => void
  onBack: () => void
  /** Choosing an area, for somebody who does not share a position. */
  onPicker: () => void
}) {
  const t = useTranslations('GamesMap')
  const locale = useLocale()
  const intl = intlLocale(locale)
  const origin = useOrigin()
  const [answer, setAnswer] = useState<Answer>('loading')
  const [refused, setRefused] = useState(false)
  // The position is sent on the player's own tap only (ADR 0067), never because of a link's.
  const [tapped, setTapped] = useState(() => !openedByLink())
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])

  const mine = tapped || origin?.area ? origin : null
  const start = mine ?? (area?.centre ? { at: area.centre, area: area.label } : null)
  const { lat, lng } = start ? roundedPosition(start.at.lat, start.at.lng) : {}
  const startArea = start?.area ?? null
  const to = destination(game, shareToken)
  const toKey = JSON.stringify(to)

  useEffect(() => {
    if (lat === undefined || lng === undefined) return
    const from = { lat, lng }
    onWay({ from, area: startArea, line: null, answered: false })
    if (!to) return setAnswer('noRouter')
    setAnswer('loading')
    const ctrl = new AbortController()
    ask({ from, to }, ctrl.signal)
      .catch((): Answer => 'noRouter')
      .then((a) => {
        if (ctrl.signal.aborted) return
        setAnswer(a)
        const line = typeof a === 'string' ? null : a.line
        onWay({ from, area: startArea, line, answered: true })
      })
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- where from and where to, by value
  }, [lat, lng, startArea, toKey, onWay])

  const leave = () => {
    onBack()
    // The keyboard goes back to the list, at the place the way was asked from.
    setTimeout(() =>
      document.querySelector<HTMLElement>('#games-list h2')?.focus({ preventScroll: true }),
    )
  }
  // Opened from the map, the way is a step of its own: the browser's Back closes it too.
  const step = useRef(false)
  useEffect(() => {
    if (!step.current && !new URL(location.href).searchParams.has('to')) {
      step.current = true
      history.pushState(history.state, '')
    }
    addEventListener('popstate', leave)
    return () => removeEventListener('popstate', leave)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once; leaving only sets state
  }, [])
  const back = () => {
    if (step.current) return history.back()
    // A link that asked for the way has shown it; the address is the map's again.
    const url = new URL(location.href)
    url.searchParams.delete('to')
    url.searchParams.delete('t')
    history.replaceState(history.state, '', url)
    leave()
  }

  const way = typeof answer === 'string' ? null : answer
  const words = !start
    ? t(refused ? 'trip.denied' : 'trip.noStart')
    : typeof answer === 'string'
      ? t(`trip.${answer}`)
      : null
  return (
    <section aria-labelledby="trip-title" className="trip">
      <button type="button" onClick={back} aria-label={t('trip.back')} className="trip-back">
        <Icon name="back" />
      </button>
      <div className="trip-card">
        <div className="trip-scroll">
          <div className="trip-go">
            <h2 id="trip-title" ref={heading} tabIndex={-1}>
              {t('trip.to', { place: game.plain.venue })}
            </h2>
            {way && (
              <p className="trip-km">
                {formatKmNumber(road(way.metres), intl)}
                <small>{' km'}</small>
              </p>
            )}
            {way && <p>{startArea ? t('trip.fromArea', { area: startArea }) : t('trip.fromMe')}</p>}
          </div>
          <p role="status" className={words ? 'trip-words' : 'sr-only'}>
            {words}
          </p>
          {!start && (
            <div className="trip-start">
              {!refused && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    void askPosition().then((r) => {
                      setTapped(true)
                      setRefused(typeof r === 'string')
                    })
                  }
                >
                  <Icon name="nearMe" className="size-[1.125rem]" />
                  {t('trip.allow')}
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={onPicker}>
                {t('area.choose')}
              </button>
            </div>
          )}
          {way && way.roads.length > 0 && (
            <ol aria-label={t('trip.roads')} className="trip-roads">
              {way.roads.map((r, i) => {
                const [icon, turned] = TURN[r.turn]
                return (
                  <li key={i}>
                    <Icon name={icon} className={turned} />
                    <span className="sr-only">{t(`trip.turn.${r.turn}`)}, </span>
                    <span>{r.name}</span> <small>{formatKm(road(r.metres), intl)}</small>
                  </li>
                )
              })}
            </ol>
          )}
          <There amenities={game.amenities} />
        </div>
        <div className="trip-acts" style={sportStyle(game.sport)}>
          {game.at && (
            <a
              href={directionsUrl(game.at)}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary"
            >
              {t('trip.google')}
            </a>
          )}
          {game.action}
        </div>
      </div>
    </section>
  )
}

/** One drawing per thing, and how high it stands: they share one ground. */
const THERE: Record<GameAmenity, { thing: { w: number; m: string }; high: number }> = {
  roof: { thing: roof, high: 110 },
  parking: { thing: motorbike, high: 116 },
  shower: { thing: shower, high: 112 },
  bibs: { thing: bibs, high: 100 },
  water: { thing: bottle, high: 96 },
}

/** What the organiser picked, and nothing where they picked nothing. */
function There({ amenities }: { amenities: readonly GameAmenity[] }) {
  const t = useTranslations('GamesMap.trip.there')
  if (amenities.length === 0) return null
  return (
    <section aria-labelledby="trip-there" className="trip-there">
      <h3 id="trip-there">{t('title')}</h3>
      <p>{t('by')}</p>
      <ul className="area-tiles">
        {amenities.map((a) => {
          const { thing, high } = THERE[a]
          return (
            <li key={a}>
              <span>
                <Drawn
                  pic={{
                    view: [-thing.w / 2 - 6, -high, thing.w + 12, high + 6],
                    seconds: 1,
                    poster: 0,
                    layers: [still(thing.m)],
                  }}
                  className="area-mark"
                />
                <span>{t(a)}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
