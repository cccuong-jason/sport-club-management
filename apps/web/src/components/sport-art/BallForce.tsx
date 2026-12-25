/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { CSSProperties } from 'react'
import type { LevelId } from '@/lib/finder'
import { sportArt, sportColors, type CourtPiece } from '@/lib/sport-art'
import { LiveForce } from './LiveForce'

/*
 * How hard somebody plays, told by what the ball does and never by a person (ADR 0066; CSS in
 * styles/ball-force.css). One scene for every place that asks for a level:
 *
 *   null  not said: a large ball at the edge, half out of the picture
 *   1     it lies still on the court
 *   2     it bounces on the spot
 *   3     it flies out over the top edge
 *   4     it tears the corner of the picture open
 *
 * Decoration: the level stands beside it in words. One element is the ball in every state, so a new
 * level moves it there. Phrasing content, so it can lie in a button.
 */

/**
 * The wind behind a flight, the air under a bounce and where it hit the court, in units of each
 * view's box. The last one is drawn in a box of its own, around the point of contact.
 */
const VIEWS = {
  card: {
    box: '0 0 374 164',
    wind: ['M24 57 270-30 304 30Z', 'M84 60 280-4 298 36Z', 'M70 26 264-42 270-29Z'],
    up: ['M283 88H311L298 146Z', 'M260 72 270 82 266 128Z', 'M334 72 324 82 330 134Z'],
  },
  tile: {
    box: '0 0 100 72',
    wind: ['M4 50 46-10 66 18Z', 'M24 56 50 2 64 22Z', 'M12 25 44-16 48-9Z'],
    up: ['M44 38H56L50.5 61Z', 'M33 32 38 37 36.5 54Z', 'M67 32 62 37 64 57Z'],
  },
} as const
const HIT = ['M19 3C2 6-2 17 14 22C6 16 8 8 19 3Z', 'M83 3C100 6 104 17 88 22C96 16 94 8 83 3Z']

/** The court's picture, laid so that the piece fills the view; a tile takes the middle of it. */
function courtIn(view: keyof typeof VIEWS, { x, y, width, flip }: CourtPiece): CSSProperties {
  const [, , w, h] = VIEWS[view].box.split(' ').map(Number) as [number, number, number, number]
  const take = view === 'tile' ? width * 0.6 : width
  const percent = (v: number) => `${(v * 100).toFixed(1)}%`
  return {
    width: percent(460 / take),
    left: percent(-(x + (width - take) / 2) / take),
    top: percent(-y / ((take * h) / w)),
    transform: flip ? 'scaleY(-1)' : undefined,
  }
}

/** A ball by itself: the picture of table tennis has a bat too, which stays on the court. */
function BallAlone({ sport, now }: { sport: string; now: boolean }) {
  const { ball, key } = sportArt(sport)
  if (!ball) return null
  return (
    <span className="force-pic" data-art={key}>
      <img
        src={ball.src}
        width={ball.width}
        height={ball.height}
        alt=""
        decoding="async"
        loading={now ? 'eager' : 'lazy'}
        // The words come first: a picture never holds back the styles or the type.
        fetchPriority="low"
      />
    </span>
  )
}

const Air = ({
  className,
  box,
  paths,
}: {
  className: string
  box: string
  paths: readonly string[]
}) => (
  <svg className={className} viewBox={box}>
    {paths.map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
)

export function BallForce({
  sport,
  level,
  view = 'card',
  mates = [],
  moves = view === 'card',
}: {
  /** The ball that moves; with `mates`, the first of several on a court for every sport. */
  sport: string
  level: LevelId | null
  view?: keyof typeof VIEWS
  /** Smaller balls lying beside it: no sport was chosen. */
  mates?: readonly string[]
  /** Its level changes in place, so it holds what every level needs, not only its own. */
  moves?: boolean
}) {
  const every = mates.length > 0
  const { piece, court, key } = sportArt(every ? null : sport)
  // The card is in the first screen; tiles wait in a sheet or a later question.
  const now = view === 'card'
  const { box, wind, up } = VIEWS[view]
  const has = (id: LevelId) => moves || level === id
  const bat = !every && key === 'table-tennis' ? sportArt(sport).ball : null
  return (
    <LiveForce
      className="force"
      sport={key}
      data-view={view}
      data-level={level ?? 0}
      data-art={key}
      style={
        {
          ...sportColors(every ? null : sport),
          ...(court && { '--court': `url(${court.src})` }),
        } as CSSProperties
      }
    >
      {has(4) && <span className="force-rim" />}
      <span className="force-court">
        {court && piece && (
          <img
            key={key}
            src={court.src}
            alt=""
            decoding="async"
            loading={now ? 'eager' : 'lazy'}
            // Larger than the text, so the first screen is not done without it: it goes first.
            fetchPriority={now ? 'high' : 'auto'}
            style={courtIn(view, piece)}
          />
        )}
      </span>
      {bat && (
        <span className="force-stage">
          <img
            className="force-bat"
            src={bat.src}
            width={bat.width}
            height={bat.height}
            alt=""
            decoding="async"
            loading={now ? 'eager' : 'lazy'}
          />
        </span>
      )}
      {has(3) && <Air className="force-wind" box={box} paths={wind} />}
      {has(2) && <Air className="force-ring" box="0 0 102 24" paths={HIT} />}
      <span className="force-shade" />
      {has(2) && <Air className="force-up" box={box} paths={up} />}
      <span className="force-stage" key={key}>
        <span className="force-ball">
          <span className="force-hop">
            <span className="force-turn">
              <BallAlone sport={sport} now={now} />
            </span>
          </span>
        </span>
        {mates.map((m) => (
          <span key={m} className="force-mate">
            <BallAlone sport={m} now={now} />
          </span>
        ))}
      </span>
      {has(4) && (
        <span className="force-bits">
          <i />
          <i />
          <i />
          <i />
        </span>
      )}
    </LiveForce>
  )
}
