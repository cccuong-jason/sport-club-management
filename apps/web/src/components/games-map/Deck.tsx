'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useState } from 'react'
import { moreGamesAction } from '@/app/[locale]/(main)/games/deck-actions'
import type { JoinOutcome } from '@/components/games/quick-join'
import { SportBall, sportStyle } from '@/components/sport-art/SportArt'
import {
  addCounts,
  deckStacks,
  mergeGames,
  withJoin,
  type DeckGame,
  type DeckStack,
} from '@/lib/games-deck'
import { pinFor, type MapPin } from '@/lib/games-map'
import { boxAround, inBox, type MapBox } from '@/lib/map-box'
import { sportArt } from '@/lib/sport-art'
import { DeckCard } from './DeckCard'
import { GameCarousel } from './GameCarousel'
import { KickoffRail } from './KickoffRail'

/*
 * The list of the Games page (ADR 0060; CSS in styles/games-deck.css). Over an area: a stack of
 * bands, one per sport. A sport, or a place on the map, opens its games one by one: a rail of
 * kick-offs and a card per game, in step, and the map flies to the chosen game's place.
 *
 * The server sends the soonest page of games as plain data; later ones come through
 * moreGamesAction on demand. Counts come from the pins, so they hold for games the list has not
 * loaded. Its own chunk: rendered on the server, hydrated after the page.
 */

export type DeckQuery = { box: string; day: string | null; for: string | null }

/** What is browsed one game at a time: a place, or a sport in the view it was opened from. */
export type Browse =
  { kind: 'place'; pin: MapPin } | { kind: 'sport'; sport: string; view: MapBox | null }

type Extra = { games: DeckGame[]; until: Record<string, number> }
const NO_EXTRA: Extra = { games: [], until: {} }
/** Around one place: its own games and nobody else's street. */
const PLACE_HALF_DEG = 0.0005
const boxParam = (b: MapBox) =>
  [b.minLat, b.minLng, b.maxLat, b.maxLng].map((v) => v.toFixed(4)).join(',')

type Join = { outcome: JoinOutcome; settled: boolean }

export default function Deck({
  games,
  until,
  pins,
  browse,
  view,
  query,
  atLeast,
  onSport,
  onChoose,
}: {
  games: DeckGame[]
  /** How far `games` is complete (a kick-off); null when nothing comes after it. */
  until: string | null
  /** The places on the map; empty for the games with no position. */
  pins: MapPin[]
  browse: Browse | null
  /** The map's view; null shows everything loaded. */
  view: MapBox | null
  query: DeckQuery
  /** The pins stopped at their limit, so a count is "at least". */
  atLeast: boolean
  onSport: (sport: string) => void
  /** The player chose a game: its place on the map (null when it has none). */
  onChoose: (pinKey: string | null) => void
}) {
  const queryKey = JSON.stringify(query)
  const [extras, setExtras] = useState<Record<string, Extra>>({})
  const extra = extras[queryKey] ?? NO_EXTRA
  // Joins since the page was drawn: the card shows the place at once.
  const [joins, setJoins] = useState<Record<string, Join>>({})

  const all = useMemo(() => mergeGames(games, extra.games), [games, extra.games])
  const pinOf = useMemo(
    () =>
      new Map(
        all.map((g) => [g.id, pinFor(pins, { venueId: g.venueId, location: g.at })?.key ?? null]),
      ),
    [all, pins],
  )
  const inFrame = (box: MapBox | null) =>
    addCounts((box ? pins.filter((p) => inBox(box, p.location)) : pins).map((p) => p.sports))
  const within = (box: MapBox | null) => all.filter((g) => !box || !g.at || inBox(box, g.at))

  if (!browse) {
    const stacks = deckStacks(within(view), inFrame(view))
    return stacks.length === 0 ? null : (
      <ul className="deck">
        {stacks.map((s) => (
          <Band key={s.sport} stack={s} atLeast={atLeast} onOpen={() => onSport(s.sport)} />
        ))}
      </ul>
    )
  }

  const place = browse.kind === 'place' ? browse.pin : null
  const sport = browse.kind === 'sport' ? browse.sport : null
  const series = `${place?.key ?? ''}|${sport ?? ''}`
  // The list is whole up to here; past it there may be games not loaded yet.
  const completeTo = Math.max(
    until === null ? Infinity : Date.parse(until),
    extra.until[series] ?? 0,
  )
  const listed = (
    browse.kind === 'place'
      ? all.filter((g) => pinOf.get(g.id) === browse.pin.key)
      : within(browse.view).filter((g) => g.sport === sport)
  )
    .filter((g) => Date.parse(g.startsAt) <= completeTo)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.id < b.id ? -1 : 1))
  const count =
    browse.kind === 'place'
      ? browse.pin.count
      : (inFrame(browse.view).find((c) => c.sport === sport)?.count ?? 0)

  const load = async () => {
    const r = await moreGamesAction({
      box: place ? boxParam(boxAround(place.location, PLACE_HALF_DEG)) : query.box,
      sport,
      day: query.day,
      for: query.for,
      from: new Date(completeTo).toISOString(),
    })
    const to = r.until === null ? Infinity : Date.parse(r.until)
    setExtras((e) => {
      const was = e[queryKey] ?? NO_EXTRA
      return {
        ...e,
        [queryKey]: {
          games: mergeGames(was.games, r.games),
          // A page that did not get past its start has nothing more to give here.
          until: { ...was.until, [series]: to > completeTo ? to : Infinity },
        },
      }
    })
  }

  return (
    <Browser
      key={series}
      games={listed.map((g) => withJoin(g, joins[g.id]?.outcome))}
      settled={(id) => joins[id]?.settled ?? false}
      more={count > listed.length && completeTo !== Infinity}
      load={load}
      onChoose={(id) => onChoose(pinOf.get(id) ?? null)}
      onJoin={(id, outcome, settled) =>
        setJoins(({ [id]: _, ...rest }) =>
          outcome ? { ...rest, [id]: { outcome, settled } } : rest,
        )
      }
    />
  )
}

/** One sport of the area: its court, its ball, how many games and the soonest. */
function Band({
  stack: { sport, games, count },
  atLeast,
  onOpen,
}: {
  stack: DeckStack
  atLeast: boolean
  onOpen: () => void
}) {
  const t = useTranslations('GamesMap.deck')
  const tSports = useTranslations('Sports')
  const key = sport as Parameters<typeof tSports>[0]
  const { court } = sportArt(sport)
  const next = games[0]
  const plus = atLeast ? '+' : ''
  return (
    <li className="deck-card" style={sportStyle(sport)}>
      <button type="button" data-sport={sport} onClick={onOpen} className="deck-band">
        <span aria-hidden className="deck-court">
          {court && (
            // eslint-disable-next-line @next/next/no-img-element -- sized, versioned, immutable
            <img src={court.small} alt="" width={court.width} height={court.height} />
          )}
        </span>
        <SportBall sport={sport} size={112} className="deck-ball" />
        <strong>{tSports.has(key) ? tSports(key) : sport}</strong>
        <span className="deck-band-line">
          {next
            ? t('bandFrom', {
                count,
                plus,
                time: next.today ? next.time : `${next.time}, ${next.day}`,
              })
            : t('band', { count, plus })}
        </span>
      </button>
    </li>
  )
}

/** Games one by one: the rail and the cards share the chosen game. */
function Browser({
  games,
  settled,
  more,
  load,
  onChoose,
  onJoin,
}: {
  games: DeckGame[]
  settled: (id: string) => boolean
  more: boolean
  load: () => Promise<void>
  onChoose: (id: string) => void
  onJoin: (id: string, outcome: JoinOutcome | null, settled: boolean) => void
}) {
  const t = useTranslations('GamesMap')
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const current = games.find((g) => g.id === picked) ?? games[0]

  const loadMore = () => {
    setBusy(true)
    setFailed(false)
    void load()
      .catch(() => setFailed(true))
      .finally(() => setBusy(false))
  }
  // At the last loaded game with more to come (or none loaded yet): fetch the next ones.
  const atEnd = more && !busy && !failed && current?.id === games.at(-1)?.id
  useEffect(() => {
    if (atEnd) loadMore()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on reaching the end
  }, [atEnd])

  const pick = (id: string) => {
    setPicked(id)
    onChoose(id)
  }
  const words = busy ? t('deck.loading') : failed ? t('deck.loadFailed') : t('deck.load')

  if (!current)
    return (
      <p role="status" className="py-6 text-[0.9375rem]">
        {words}
        {failed && (
          <button type="button" onClick={loadMore} className="btn btn-secondary mt-3 w-full">
            {t('retry')}
          </button>
        )}
      </p>
    )
  return (
    <div className="browser">
      <KickoffRail
        games={games}
        current={current.id}
        onPick={pick}
        more={more ? { label: words, busy, onLoad: loadMore } : null}
      />
      <GameCarousel games={games} current={current.id} onPick={pick} label={t('deck.cards')}>
        {(g) => (
          <DeckCard
            game={g}
            settled={settled(g.id)}
            onJoin={(outcome, done) => onJoin(g.id, outcome, done)}
          />
        )}
      </GameCarousel>
    </div>
  )
}
