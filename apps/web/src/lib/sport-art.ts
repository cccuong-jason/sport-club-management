/*
 * The pictures of the visual system (DESIGN.md section 9, ADR 0059), from one Blender scene per
 * sport (design/3d): the ball on its court, the ball cut out, and the empty court. Pure data, safe in
 * server and client code. Files live in public/sport and are named by version, so they can be
 * cached for a year: a new render gets a new version, never the same name.
 */

const VERSION = 'v1'

export const ART_KEYS = [
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table-tennis',
] as const
type ArtKey = (typeof ART_KEYS)[number] | 'all'

export type Picture = {
  src: string
  srcSet: string
  /** The small file alone, for a phone. */
  small: string
  width: number
  height: number
}

export type Ball = Picture & {
  /** Where it lies on a game card. */
  onCard: OnCard
}

/** A piece of a court's picture, in its pixels at 460 by 300. */
export type CourtPiece = {
  x: number
  y: number
  width: number
  /** Upside down: a plain floor below its lines instead of above them. */
  flip: boolean
}

export type SportArt = {
  /** `all` is the picture with every ball: a sport without its own render, or no sport at all. */
  key: ArtKey
  /** The upright render, cropped small: tiles and thumbnails. */
  thumb: string
  /** The ball alone, on nothing; null for a sport without its own render. */
  ball: Ball | null
  /** The court without its ball, seen by the same camera; null as above. */
  court: Picture | null
  /** The part of the court with no line where words stand; null as above. */
  piece: CourtPiece | null
  /** The court again, taller: the picture of a game card; null as above. */
  plate: (Picture & { onCard: OnCard }) | null
}

const file = (name: string, type = 'webp') => `/sport/${name}.${VERSION}.${type}`

const picture = (name: string, small: number, large: number, height: number): Picture => ({
  src: file(`${name}-${large}`),
  srcSet: `${file(`${name}-${small}`)} ${small}w, ${file(`${name}-${large}`)} ${large}w`,
  small: file(`${name}-${small}`),
  width: large,
  height,
})

/** Right, top and width in CSS pixels. */
type OnCard = readonly [right: number, top: number, width: number]

/**
 * Each cutout's size, then where the ball and the court lie on a game card: from the right, so a
 * narrower card keeps the ball breaking its frame. Both come from one camera, so they agree.
 */
const CARDS: Record<
  Exclude<ArtKey, 'all'>,
  { cutout: readonly [number, number]; ball: OnCard; plate: OnCard }
> = {
  football: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  futsal: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  volleyball: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  basketball: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  badminton: { cutout: [418, 388], ball: [17, 57, 176], plate: [-120, -14, 386] },
  pickleball: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  tennis: { cutout: [393, 392], ball: [-6, 58, 165], plate: [-60, -34, 386] },
  'table-tennis': { cutout: [605, 566], ball: [12, 64, 175], plate: [-17, -6, 267] },
}

/** Top left corner and width of each piece; with `flip` they are those of the turned picture. */
const PIECES: Record<
  Exclude<ArtKey, 'all'>,
  readonly [x: number, y: number, width: number, flip?: 'flip']
> = {
  football: [172, 86, 250],
  futsal: [180, 98, 232],
  volleyball: [172, 121, 224, 'flip'],
  basketball: [204, 58, 224],
  badminton: [60, 149, 224, 'flip'],
  pickleball: [60, 93, 224, 'flip'],
  tennis: [60, 93, 224, 'flip'],
  'table-tennis': [120, 159, 224, 'flip'],
}

function pieceOf(key: Exclude<ArtKey, 'all'>): CourtPiece {
  const [x, y, width, flip] = PIECES[key]
  return { x, y, width, flip: flip !== undefined }
}

function ballOf(key: Exclude<ArtKey, 'all'>): Ball {
  const { cutout, ball } = CARDS[key]
  const [width, height] = cutout
  const [small, src] = [file(`${key}-ball-180`), file(`${key}-ball-360`)]
  return {
    src,
    srcSet: `${small} 180w, ${src} ${width}w`,
    small,
    width,
    height,
    onCard: ball,
  }
}

/** Grass is a heavy file: football's court has detail only in its piece (design/3d/courtpiece.py). */
function courtOf(key: Exclude<ArtKey, 'all'>): Picture {
  const court = picture(`${key}-court`, 460, 920, 600)
  return key === 'football' ? { ...court, src: file('football-court-piece-920') } : court
}

function build(key: ArtKey): SportArt {
  return {
    key,
    thumb: file(`${key}-card-400`),
    ball: key === 'all' ? null : ballOf(key),
    court: key === 'all' ? null : courtOf(key),
    piece: key === 'all' ? null : pieceOf(key),
    plate:
      key === 'all'
        ? null
        : { ...picture(`${key}-plate`, 460, 800, 783), onCard: CARDS[key].plate },
  }
}

const ART = Object.fromEntries([...ART_KEYS, 'all' as const].map((k) => [k, build(k)])) as Record<
  ArtKey,
  SportArt
>

/** The pictures of a sport id from core (`table_tennis`); null or an unknown id gets every ball. */
export function sportArt(sport: string | null): SportArt {
  const key = sport?.replace('_', '-')
  return ART[(ART_KEYS as readonly string[]).includes(key ?? '') ? (key as ArtKey) : 'all']
}

export type SportColors = Record<'--k' | '--tint' | '--deep' | '--tone' | '--ray', string>

/**
 * A sport's colours as CSS variables: `--k` the dark hue under white text on a picture, `--tint` a
 * card's body, `--deep` the shade over a court, `--tone` the time, icons and button on the body
 * (the deep colour, or the pale tint in the dark theme), `--ray` the light behind a card's ball.
 */
export function sportColors(sport: string | null): SportColors {
  const { key } = sportArt(sport)
  const id = key === 'all' ? 'other' : key
  return {
    '--k': `hsl(var(--scrim-${id}))`,
    '--tint': `hsl(var(--tint-${id}))`,
    '--deep': `hsl(var(--deep-${id}))`,
    '--tone': `hsl(var(--tone-${id}))`,
    '--ray': `hsl(var(--ray-${id}))`,
  }
}
