/*
 * The card's shape and where a picture lies in it (ADR 0076). The frame is always filled, whatever
 * the picture; a face goes to the same place on every card, right of the number and above the name.
 */

export const CARD = { width: 300, height: 436 } as const
/** A shirt: two shoulders and the neck between them; the lower edge leans. */
export const SHAPE =
  'M14 66L90 20Q97 15 106 15H112Q150 62 188 15H194Q203 15 210 20L286 66Q300 74 300 90V398Q300 412 286 414L16 434Q0 435 0 420V90Q0 74 14 66Z'
/** The part of the card the picture may be seen in. */
export const WINDOW = 'M0 0H300V276L0 302Z'
/** The number, the sport and the position lie on this, so no picture ever runs under them. */
export const COLUMN = 'M0 0H136L100 302H0Z'
export const FIELD = 'M0 300L300 274V436H0Z'
export const COLLAR = 'M99 8Q150 82 201 8'

/** The picture's frame, in units of the card. */
export const FRAME = { x: 78, y: 0, width: 222, height: 300 } as const
/** Where the middle of a face goes, and how tall it is. */
export const FACE = { x: 204, y: 142, height: 88 } as const
export const MAX_ZOOM = 6
/** How far a cut-out may come down: above a head it has nothing, so nothing is missing there. */
export const HEADROOM = 130

export type Size = { width: number; height: number }
export type Face = { x: number; y: number; height: number }
/** The picture's scale and its upper left corner, in units of the card. */
export type Place = { scale: number; x: number; y: number }
/** The same without units: 1 just fills the frame; the shares say how the overhang is split. */
export type Position = { x: number; y: number; zoom: number }

const between = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The smallest scale that leaves no gap. */
export const fillScale = (p: Size) => Math.max(FRAME.width / p.width, FRAME.height / p.height)

/** The nearest place without a gap; `room` is what may stay free above a cut-out. */
export function clampPlace(p: Size, at: Place, room = 0): Place {
  const least = fillScale(p)
  const scale = between(at.scale, least, least * MAX_ZOOM)
  const right = FRAME.x + FRAME.width - p.width * scale
  const bottom = FRAME.y + FRAME.height - p.height * scale
  return {
    scale,
    x: between(at.x, Math.min(right, FRAME.x), FRAME.x),
    y: between(at.y, Math.min(bottom, FRAME.y), FRAME.y + room),
  }
}

/** The first place of a picture: its face where every face is, or its upper middle without one. */
export function firstPlace(p: Size, face: Face | null, room = 0): Place {
  const least = fillScale(p)
  if (!face)
    return clampPlace(p, {
      scale: least,
      x: FRAME.x + (FRAME.width - p.width * least) / 2,
      y: FRAME.y + (FRAME.height - p.height * least) / 4,
    })
  const scale = Math.max(least, FACE.height / face.height)
  return clampPlace(p, { scale, x: FACE.x - face.x * scale, y: FACE.y - face.y * scale }, room)
}

/** Larger or smaller around the place of the face. */
export function zoomPlace(p: Size, at: Place, scale: number, room = 0): Place {
  const r = clampPlace(p, { ...at, scale }, room).scale / at.scale
  return clampPlace(
    p,
    {
      scale: at.scale * r,
      x: FACE.x - (FACE.x - at.x) * r,
      y: FACE.y - (FACE.y - at.y) * r,
    },
    room,
  )
}

export function placeOf(p: Size, at: Position): Place {
  const scale = fillScale(p) * between(at.zoom, 1, MAX_ZOOM)
  return clampPlace(p, {
    scale,
    x: FRAME.x - (p.width * scale - FRAME.width) * at.x,
    y: FRAME.y - (p.height * scale - FRAME.height) * at.y,
  })
}

export function positionOf(p: Size, at: Place): Position {
  const over = (size: number, frame: number, start: number) =>
    size - frame < 0.01 ? 0.5 : between(start / (size - frame), 0, 1)
  return {
    x: over(p.width * at.scale, FRAME.width, FRAME.x - at.x),
    y: over(p.height * at.scale, FRAME.height, FRAME.y - at.y),
    zoom: between(at.scale / fillScale(p), 1, MAX_ZOOM),
  }
}
