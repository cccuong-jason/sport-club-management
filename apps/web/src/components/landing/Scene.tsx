import type { CSSProperties } from 'react'
import { preload } from 'react-dom'
import {
  DIGITS,
  ROOM,
  ROOM_SHADE,
  roomPicture,
  shirtPicture,
  shirtShade,
  SHIRT_NUMBERS,
  TALL,
  WAITING,
  type Form,
} from './art'

/*
 * The still changing room (ADR 0081; CSS in styles/landing, motion in effects/room.ts). Everything is
 * placed by the picture's own units, so the server draws the whole scene. Decoration.
 */

/** The same picture drawn wide and tall; the browser loads one. */
export function Plate({
  picture,
  size,
  lazy = false,
  className,
}: {
  picture: (form: Form) => string
  size: Record<Form, { w: number; h: number }>
  lazy?: boolean
  className?: string
}) {
  return (
    <picture className={className}>
      <source media={TALL} srcSet={picture('tall')} width={size.tall.w} height={size.tall.h} />
      <img
        src={picture('wide')}
        width={size.wide.w}
        height={size.wide.h}
        alt=""
        draggable={false}
        decoding="async"
        {...(lazy ? { loading: 'lazy' as const } : { fetchPriority: 'high' as const })}
      />
    </picture>
  )
}

/** `--x` and the like for both pictures; the stylesheet picks one. */
export const both = (values: Record<Form, Record<string, number> | undefined>) =>
  Object.fromEntries(
    (['wide', 'tall'] as const).flatMap((form) =>
      Object.entries(values[form] ?? {}).map(([name, value]) => [`--${name}-${form}`, value]),
    ),
  ) as CSSProperties

const STROKE = 23

function ShirtNumber({ value }: { value: number }) {
  const digits = [...String(value)]
  return (
    <svg className="lp-number" viewBox="-30 0 60 31">
      {digits.map((digit, i) => (
        <path
          key={i}
          transform={`translate(${i * STROKE - (digits.length * STROKE - 3) / 2} 0)`}
          d={DIGITS[Number(digit)]}
        />
      ))}
    </svg>
  )
}

/** `day`: the day of the month that was chosen; it stands on the two other shirts. */
export function Room({ day }: { day: number | null }) {
  // The stylesheet names it, and it belongs to the first thing seen.
  preload(ROOM_SHADE, { as: 'image', fetchPriority: 'high' })
  return (
    <div className="lp-scene" aria-hidden>
      <div className="lp-stage" data-stage>
        <div className="lp-back">
          <Plate picture={roomPicture} size={ROOM} />
          <Plate picture={roomPicture} size={ROOM} className="lp-under" />
          <div className="lp-paint" />
          {/* The room is lit; the dark over it has a hole where the lamp shines (ADR 0097). */}
          <div className="lp-dark" />
          <div className="lp-lamps" />
        </div>
        {[0, 1, 2].map((place) => {
          const at = (form: Form) => {
            const { x, y, w, h, hook, chest } = ROOM[form].shirts[place]!
            return {
              x,
              y,
              w,
              h,
              hx: hook[0] - x,
              hy: hook[1] - y,
              cx: chest[0] - x,
              cy: chest[1] - y,
            }
          }
          const number = SHIRT_NUMBERS[place]
          return (
            <div
              key={place}
              className="lp-shirt"
              data-waiting={place === WAITING || undefined}
              style={both({ wide: at('wide'), tall: at('tall') })}
            >
              <Plate
                picture={(form) => shirtPicture(form, place)}
                size={{ wide: ROOM.wide.shirts[place]!, tall: ROOM.tall.shirts[place]! }}
              />
              {number != null && <ShirtNumber value={day ?? number} />}
              <Plate
                picture={(form) => shirtShade(form, place)}
                size={{ wide: ROOM.wide.shirts[place]!, tall: ROOM.tall.shirts[place]! }}
                className="lp-dim"
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
