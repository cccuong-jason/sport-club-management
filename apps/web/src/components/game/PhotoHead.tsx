/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { CSSProperties } from 'react'
import { sportArt } from '@/lib/sport-art'

/*
 * The photo of a game (DECISIONS of 1 Jan 2027; CSS in styles/game-parts.css): the sport's court with its
 * ball on it, from the two sharp renders, under one dark green shade for the white words. A sport's own
 * colour is seen only here. No server or client code: words come in as props.
 */

/** The picture alone, to fill a positioned parent; decoration. `eager` where it is seen at once. */
export function SportPhoto({ sport, eager = false }: { sport: string | null; eager?: boolean }) {
  const { ball, plate, thumb } = sportArt(sport)
  const loading = eager ? 'eager' : 'lazy'
  if (!ball || !plate)
    return (
      <span className="photo-art" aria-hidden>
        <img src={thumb} width={400} height={522} alt="" loading={loading} className="photo-all" />
      </span>
    )
  // Both renders come from one camera: the ball's place on the court, in parts of the court's size.
  const [courtRight, courtTop, width] = plate.onCard
  const [ballRight, ballTop, ballWidth] = ball.onCard
  const height = (width * plate.height) / plate.width
  const ballHeight = (ballWidth * ball.height) / ball.width
  const part = (n: number) => `${(n * 100).toFixed(2)}%`
  return (
    <span
      className="photo-art"
      aria-hidden
      style={
        {
          '--ball-right': ((ballRight - courtRight) / width).toFixed(4),
          '--ball-y': part((ballTop - courtTop + ballHeight / 2) / height),
        } as CSSProperties
      }
    >
      <span className="photo-scene">
        <img
          src={plate.src}
          srcSet={plate.srcSet}
          sizes="(max-width: 760px) 460px, 800px"
          width={plate.width}
          height={plate.height}
          alt=""
          loading={loading}
          decoding="async"
        />
        <img
          src={ball.src}
          srcSet={ball.srcSet}
          sizes="(max-width: 760px) 200px, 340px"
          width={ball.width}
          height={ball.height}
          alt=""
          loading={loading}
          decoding="async"
          className="photo-ball"
          style={{
            right: part((ballRight - courtRight) / width),
            top: part((ballTop - courtTop) / height),
            width: part(ballWidth / width),
          }}
        />
      </span>
    </span>
  )
}

/** The top of an open game or of a chosen day: the photo with the hour and the date as one object. */
export function PhotoHead({
  sport,
  sportName,
  time,
  date,
  off = false,
  eager,
}: {
  sport: string | null
  /** For screen readers; a reader who sees has the ball and the court. */
  sportName: string
  /** Empty for something without an hour: the date is then the large line. */
  time: string
  /** "Saturday 02/01". */
  date: string
  /** Over or called off: the picture loses its colour. */
  off?: boolean
  eager?: boolean
}) {
  return (
    <div className="photo photo-head" data-off={off || undefined}>
      <SportPhoto sport={sport} eager={eager} />
      <p className="photo-words">
        <b>{time || date}</b>
        {time && <span>{date}</span>}
        <span className="sr-only">{sportName}</span>
      </p>
    </div>
  )
}
