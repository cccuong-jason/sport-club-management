'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { moreGamesAction } from '@/app/[locale]/(main)/games/deck-actions'
import { GameRow } from '@/components/game/GameRow'
import { Distance } from '@/components/match/Distance'
import { byStart, mergeGames, openAtStart, type DeckGame } from '@/lib/games-deck'
import { pinFor, type MapPin } from '@/lib/games-map'
import { boxAround, inBox, type MapBox } from '@/lib/map-box'

/*
 * The list of Find a game (owner, 1 Jan 2027): every game in view, soonest first, one of them open in its
 * place and the others as rows. A row or a pin opens its game and closes the other.
 *
 * The server sends the soonest page of games, already drawn; later ones, and a place's that are not here
 * yet, come through moreGamesAction. Its own chunk: rendered on the server, hydrated after the page.
 */

export type DeckQuery = {
  box: string
  /** The chosen area, in place of the box. */
  area?: string | null
  sport: string | null
  day: string | null
  for: string | null
  level?: number | null
}

/** The game asked for: itself, or the soonest at a place on the map. */
export type Opened = { key: string } | { game: string }

type Extra = { games: DeckGame[]; until: number }
const NO_EXTRA: Extra = { games: [], until: 0 }
/** Around one place: its own games and nobody else's street. */
const PLACE_HALF_DEG = 0.0005
const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

export default function Deck({
  games,
  until,
  pins,
  opened,
  view,
  query,
  first,
  onOpen,
  onTrip,
}: {
  games: DeckGame[]
  /** How far `games` is complete (a kick-off); null when nothing comes after it. */
  until: string | null
  /** The places on the map; empty for the games with no position. */
  pins: MapPin[]
  opened: Opened | null
  /** The map's view; null shows everything loaded. */
  view: MapBox | null
  query: DeckQuery
  /** Whether a game is open while none is asked for (openAtStart); `wide`: only beside the map (before the
   * browser has said how wide it is). */
  first: boolean | 'wide'
  /** The player chose a game: itself and its place on the map (null when it has none). */
  onOpen: (game: string, pinKey: string | null) => void
  onTrip: (game: DeckGame) => void
}) {
  const t = useTranslations('GamesMap')
  const queryKey = JSON.stringify(query)
  const [extras, setExtras] = useState<Record<string, Extra>>({})
  const extra = extras[queryKey] ?? NO_EXTRA
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')

  const all = useMemo(() => mergeGames(games, extra.games).sort(byStart), [games, extra.games])
  const pinOf = useMemo(
    () =>
      new Map(
        all.map((g) => [g.id, pinFor(pins, { venueId: g.venueId, location: g.at })?.key ?? null]),
      ),
    [all, pins],
  )
  const key = opened && 'key' in opened ? opened.key : null
  const asked =
    opened && all.find((g) => ('game' in opened ? g.id === opened.game : pinOf.get(g.id) === key))

  // The list is whole up to here; past it there may be games not loaded yet.
  const completeTo = Math.max(until === null ? Infinity : Date.parse(until), extra.until)
  const inFrame = all.filter((g) => !view || !g.at || inBox(view, g.at))
  const listed = all.filter(
    (g) => g === asked || (inFrame.includes(g) && Date.parse(g.startsAt) <= completeTo),
  )
  const count = pins.reduce((n, p) => n + (!view || inBox(view, p.location) ? p.count : 0), 0)
  const more = completeTo !== Infinity && count > listed.length
  const current = asked ?? (first && !opened ? openAtStart(listed) : undefined)

  const load = (place?: MapPin) => {
    setState('busy')
    void moreGamesAction({
      ...query,
      ...(place && { box: boxParam(boxAround(place.location, PLACE_HALF_DEG)), area: null }),
      from: place ? null : new Date(completeTo).toISOString(),
    }).then(
      (r) => {
        const to = r.until === null ? Infinity : Date.parse(r.until)
        setExtras((e) => {
          const was = e[queryKey] ?? NO_EXTRA
          return {
            ...e,
            [queryKey]: {
              games: mergeGames(was.games, r.games),
              // A page that did not get past its start has nothing more to give here.
              until: place ? was.until : to > completeTo ? to : Infinity,
            },
          }
        })
        setState('idle')
      },
      () => setState('failed'),
    )
  }
  // A place none of whose games is here yet, or a view with games but none loaded: fetch them.
  const missing = key !== null && !asked ? pins.find((p) => p.key === key) : undefined
  const wants = missing ? missing.key : more && listed.length === 0 ? queryKey : null
  useEffect(() => {
    if (wants !== null) load(missing)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each thing that is missing
  }, [wants])

  // Chosen on the map or in the list: the opened game comes into sight, and the keyboard goes to it.
  const list = useRef<HTMLUListElement>(null)
  const askedId = asked?.id
  useEffect(() => {
    if (!askedId) return
    const item = list.current?.querySelector<HTMLElement>(`[data-card="${askedId}"]`)
    const scroll = item?.closest<HTMLElement>('.deck-scroll')
    if (!item || !scroll) return
    item.focus({ preventScroll: true })
    const [a, b] = [item.getBoundingClientRect(), scroll.getBoundingClientRect()]
    if (a.top < b.top || a.bottom > b.bottom) scroll.scrollBy({ top: a.top - b.top - 4 })
  }, [askedId, opened])

  return (
    <>
      {listed.length > 0 && (
        <ul ref={list} className="game-list">
          {listed.flatMap((g) => {
            const open = g === current
            return [
              open && (
                <li
                  key={`open:${g.id}`}
                  data-card={g.id}
                  data-wide={first === 'wide' || undefined}
                  tabIndex={-1}
                  aria-label={g.plain.name}
                  className="game-opened"
                  onClick={(e) =>
                    (e.target as HTMLElement).closest('[data-trip]') ? onTrip(g) : undefined
                  }
                >
                  {g.open}
                </li>
              ),
              (!open || first === 'wide') && (
                <GameRow
                  key={g.id}
                  data-narrow={open}
                  sport={g.sport}
                  sportName={g.sportName}
                  time={g.time}
                  date={g.date}
                  title={g.title}
                  place={g.plain.venue}
                  distance={g.at && <Distance {...g.at} />}
                  left={g.left}
                  waiting={g.waiting}
                  press={(words) => (
                    <button
                      type="button"
                      data-game={g.id}
                      aria-expanded={false}
                      onClick={() => onOpen(g.id, pinOf.get(g.id) ?? null)}
                      className="game-press"
                    >
                      {words}
                    </button>
                  )}
                />
              ),
            ]
          })}
        </ul>
      )}
      <p role="status" className={state === 'idle' ? 'sr-only' : 'deck-hint py-2'}>
        {state === 'busy' ? t('deck.loading') : state === 'failed' ? t('deck.loadFailed') : ''}
      </p>
      {(more || state === 'failed') && (
        <button
          type="button"
          disabled={state === 'busy'}
          onClick={() => load(missing)}
          className="btn btn-secondary mt-2 w-full"
        >
          {state === 'failed' ? t('retry') : t('loadMore')}
        </button>
      )}
    </>
  )
}
