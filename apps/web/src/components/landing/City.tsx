/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
'use client'

import { useRef, type ReactNode } from 'react'
import { COURTS, WIDE_ONLY, type CourtId } from '@/lib/courts'
import { ballPicture, CITY, cityPicture, courtPicture, TALL, type Form } from './art'
import { both, Plate } from './Scene'
import { useChange, useEffects } from './use-effects'
import { plain, type Link } from './use-finder'
import { areaOf, fill, type AreaView, type Copy, type GameView } from './view'

/*
 * The city at night (ADR 0081; CSS in styles/landing/city.css, motion in effects/city.ts): a court with a game is
 * lit and has its ball over it, and a press on the ball shows that game. An illustration: where a court
 * stands says nothing about the venue, so the card names the area.
 */

type PinWords = Record<'leftOne' | 'leftMany' | 'courts', string>

const placesLeft = (left: number, words: PinWords) =>
  left === 1 ? words.leftOne : fill(words.leftMany, { count: left })

/** A court's own piece of the lit city. The one that a tall picture lacks is not displayed there. */
function CourtLight({ id }: { id: CourtId }) {
  const [wide, tall] = [CITY.wide.courts[id], CITY.tall.courts[id]]
  return (
    <picture>
      {tall && (
        <source
          media={TALL}
          srcSet={courtPicture('tall', id)}
          width={tall.lit[2]}
          height={tall.lit[3]}
        />
      )}
      <img
        src={courtPicture('wide', id)}
        width={wide!.lit[2]}
        height={wide!.lit[3]}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    </picture>
  )
}

function CityScene({
  lit,
  shown,
  onShow,
  href,
  areas,
  copy,
  words,
}: {
  lit: ReadonlyMap<CourtId, GameView>
  /** The court whose card is open. */
  shown: CourtId | null
  onShow: (id: CourtId) => void
  href: (game: GameView) => string
  areas: readonly AreaView[]
  copy: Copy
  words: PinWords
}) {
  const at = (id: CourtId) => (form: Form) => {
    const court = CITY[form].courts[id]
    if (!court) return undefined
    const [bx, by] = court.ball
    const [x, y, w, h] = court.lit
    return { bx, by, r: court.r, x, y, w, h }
  }
  return (
    <div className="lp-scene">
      <div className="lp-plates" data-plates>
        <div className="lp-stage" data-stage>
          <div className="lp-night" aria-hidden>
            <Plate picture={cityPicture} size={CITY} lazy />
            {COURTS.map(({ id }) => (
              <div
                key={id}
                className="lp-court"
                data-court={id}
                data-lit={lit.has(id) || undefined}
                data-wide={id === WIDE_ONLY || undefined}
                style={both({ wide: at(id)('wide'), tall: at(id)('tall') })}
              >
                <CourtLight id={id} />
              </div>
            ))}
            <canvas />
          </div>
          <div role="group" aria-label={words.courts}>
            {COURTS.map(({ id, sports }) => {
              const game = lit.get(id)
              const sport = game?.sport ?? sports[0]
              const open = game !== undefined && shown === id
              let card: ReactNode = null
              if (game) {
                const area = areaOf(game, areas, copy)
                const left = placesLeft(game.left, words)
                card = (
                  <>
                    <button
                      type="button"
                      className="lp-pin-hit"
                      aria-expanded={open}
                      aria-controls={`court-${id}`}
                      aria-label={`${game.sportName}, ${game.time}, ${game.when}, ${area}, ${left}`}
                      onPointerEnter={(e) => e.pointerType === 'mouse' && onShow(id)}
                      onFocus={() => onShow(id)}
                      onClick={() => onShow(id)}
                    />
                    <div id={`court-${id}`} className="lp-card" data-show={open || undefined}>
                      <b>{game.time}</b>
                      <p>
                        <span>{area}</span> <span>{game.when}</span> <small>{left}</small>
                      </p>
                      <a href={href(game)} className="lp-btn" data-tone="pitch">
                        {game.asks ? copy.joinAsk : copy.join}
                        <span className="sr-only">
                          : {game.sportName}, {game.time}
                        </span>
                      </a>
                    </div>
                  </>
                )
              }
              return (
                <div
                  key={id}
                  className="lp-spot"
                  data-pin={id}
                  data-sport={sport}
                  data-lit={game ? '' : undefined}
                  data-wide={id === WIDE_ONLY || undefined}
                  style={both({ wide: at(id)('wide'), tall: at(id)('tall') })}
                >
                  {/* A new sport is a new ball: nothing of the turning one stays behind. */}
                  <span key={sport} className="lp-pin" aria-hidden>
                    <img src={ballPicture(sport)} width={192} height={192} alt="" loading="lazy" />
                    <i className="lp-dim" data-ball={sport} />
                  </span>
                  {card}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Without JavaScript the first games stand in a list; the courts only open with it. */
const LISTED = 20

export type CityWords = PinWords &
  Record<
    | 'gamesOne'
    | 'gamesMany'
    | 'open'
    | 'create'
    | 'seeAll'
    | 'none'
    | 'noneYet'
    | 'noneHere'
    | 'nearest'
    | 'lookedTo'
    | 'failed'
    | 'failedBody'
    | 'retry'
    | 'level'
    | 'allLevels'
    | 'credit',
    string
  >

/**
 * The answer as a city at night (ADR 0081; styles/landing/city.css, motion in effects/city.ts): how many games fit,
 * and a lit court for the soonest ones.
 */
export function CitySection(props: {
  /** The games that fit, soonest first. */
  games: readonly GameView[]
  /** The courts they light, and the one whose card is open. */
  lit: ReadonlyMap<CourtId, GameView>
  shown: CourtId | null
  onShow: (id: CourtId | null) => void
  /** The city has no game at all, whatever was chosen. */
  empty: boolean
  /** No list was cut: the number is the whole number. */
  whole: boolean
  /** How far the games were looked at, in words, when it was cut. */
  lookedTo: string | null
  failed: boolean
  /** The chosen area has no game at all, and the nearest one that has. */
  noneHere: boolean
  nearest: AreaView | null
  onArea: (area: AreaView) => void
  /** The level the address asks for, in words. */
  level: string | null
  areas: readonly AreaView[]
  gameHref: (game: GameView) => string
  /** This page again, opening a game, and every game that fits. */
  again: string
  createHref: string
  allHref: string
  link: Link
  /** Grows with every search: the courts light up again. */
  searches: number
  ready: boolean
  copy: Copy
  ui: CityWords
}) {
  const { games, lit, whole, failed, level, areas, gameHref, link, ready, copy, ui } = props
  const section = useRef<HTMLElement>(null)
  const { current: effects } = useEffects(
    section,
    () => import('./effects/city').then((m) => m.startCity),
    true,
  )
  // Other courts answer: they light one by one.
  useChange([...lit].map(([id, g]) => id + g.id).join() + props.searches, () => {
    props.onShow(null)
    effects.current?.light()
  })

  const count = `${games.length}${whole ? '' : '+'}`
  const noun = games.length === 1 && whole ? ui.gamesOne : ui.gamesMany
  const none = games.length === 0
  // A number is never 0: words say it.
  const words = failed
    ? ui.failed
    : none
      ? props.noneHere
        ? ui.noneHere
        : props.empty
          ? ui.none
          : ui.noneYet
      : null
  const state = failed ? 'failed' : none ? 'none' : 'some'
  const unlit = games.length - lit.size

  return (
    <section
      ref={section}
      id="city"
      className="lp-section lp-city"
      data-state={state}
      aria-labelledby="city-title"
    >
      <CityScene
        lit={lit}
        shown={props.shown}
        onShow={props.onShow}
        href={gameHref}
        areas={areas}
        copy={copy}
        words={ui}
      />
      <div className="lp-veil" aria-hidden />
      <div className="lp-say">
        <h2
          id="city-title"
          tabIndex={-1}
          data-words={(words && (props.noneHere || !props.empty)) || undefined}
        >
          {words ?? (
            <>
              <b data-count>{count}</b> {noun} <br />
              {ui.open}
            </>
          )}
        </h2>
        {failed && <p>{ui.failedBody}</p>}
        {!failed && none && !whole && props.lookedTo && (
          <p>{fill(ui.lookedTo, { day: props.lookedTo })}</p>
        )}
        {level && (
          <p>
            {fill(ui.level, { level: level })}{' '}
            <a {...link({ level: null }, false)} className="lp-link">
              {ui.allLevels}
            </a>
          </p>
        )}
        {failed && (
          <a
            className="lp-btn"
            href={props.again}
            onClick={(e) => {
              e.preventDefault()
              location.reload()
            }}
          >
            {ui.retry}
          </a>
        )}
        {!failed && none && (
          <a className="lp-btn" href={props.createHref}>
            {ui.create}
          </a>
        )}
        {!failed && none && props.nearest && (
          <p>
            {ui.nearest}{' '}
            <a
              {...link({ area: props.nearest.id, city: props.nearest.city }, false)}
              onClick={(e) => {
                if (!plain(e)) return
                e.preventDefault()
                props.onArea(props.nearest!)
              }}
              className="lp-link"
            >
              {props.nearest.label}
            </a>
          </p>
        )}
        {!failed && !none && (unlit > 0 || !whole || lit.has(WIDE_ONLY)) && (
          <a
            className="lp-btn"
            href={props.allHref}
            // Only a phone's picture has a court too few for them.
            data-tall={(unlit === 0 && whole) || undefined}
          >
            {ui.seeAll}
          </a>
        )}
        {!none && (
          <noscript>
            <ul className="lp-list">
              {games.slice(0, LISTED).map((g) => (
                <li key={g.id}>
                  <a href={gameHref(g)}>
                    <b>{g.time}</b> {g.when}, {g.sportName}, {areaOf(g, areas, copy)},{' '}
                    {placesLeft(g.left, ui)}
                  </a>
                </li>
              ))}
            </ul>
          </noscript>
        )}
      </div>
      <p className="sr-only" role="status">
        {ready && !failed && (words ?? `${count} ${noun} ${ui.open}`)}
      </p>
      <a className="lp-credit" href="https://www.openstreetmap.org/copyright">
        <span>{ui.credit}</span>
      </a>
    </section>
  )
}
