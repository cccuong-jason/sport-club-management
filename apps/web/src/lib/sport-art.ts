/*
 * The pictures of the visual system (DESIGN.md section 9, ADR 0059), from one Blender scene per
 * sport (design/3d): the ball on its court as a wide hero, the ball cut out, and the empty court. Pure data, safe in
 * server and client code. Files live in public/sport and are named by version, so they can be
 * cached for a year: a new render gets a new version, never the same name.
 */

const VERSION = 'v1'

const ART_KEYS = [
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
  /** Where the ball lies on a match card: left, top and width in CSS pixels. */
  onCard: readonly [left: number, top: number, width: number]
}

export type SportArt = {
  /** `all` is the picture with every ball: a sport without its own render, or no sport at all. */
  key: ArtKey
  hero: Picture
  /** The upright render, cropped small: tiles and thumbnails. */
  thumb: string
  /** The ball alone, on nothing; null for a sport without its own render. */
  ball: Ball | null
  /** The court without its ball, seen by the same camera; null as above. */
  court: Picture | null
  /** The ball's outline in the hero, as a CSS clip-path: it lies over the giant time. */
  front: string | null
  /** The ball rolling in (football only). */
  roll: string | null
}

const file = (name: string) => `/sport/${name}.${VERSION}.webp`

const picture = (name: string, small: number, large: number, height: number): Picture => ({
  src: file(`${name}-${large}`),
  srcSet: `${file(`${name}-${small}`)} ${small}w, ${file(`${name}-${large}`)} ${large}w`,
  small: file(`${name}-${small}`),
  width: large,
  height,
})

// The camera and the ball are the same for every round ball (design/3d/ball.txt). `cqw` is a
// hundredth of the scene's width.
const BALL = 'circle(12.683cqw at 73.5% 38.177%)'
const FRONT: Partial<Record<ArtKey, string>> = {
  football: BALL,
  futsal: BALL,
  volleyball: BALL,
  basketball: BALL,
  pickleball: BALL,
  tennis: 'circle(13.4cqw at 73.4% 38.2%)',
}

const ROUND = [350, 350, 138, 102, 164] as const
/** Each cutout's size, then its place on a card (the camera's own, but the bat is made smaller). */
const BALLS: Record<Exclude<ArtKey, 'all'>, readonly [number, number, number, number, number]> = {
  football: ROUND,
  futsal: ROUND,
  volleyball: ROUND,
  basketball: ROUND,
  pickleball: ROUND,
  badminton: [418, 388, 24, 69, 195],
  tennis: [393, 392, 128, 92, 184],
  'table-tennis': [605, 566, 86, 72, 216],
}

function ballOf(key: Exclude<ArtKey, 'all'>): Ball {
  const [width, height, left, top, onCard] = BALLS[key]
  const [small, src] = [file(`${key}-ball-180`), file(`${key}-ball-360`)]
  return {
    src,
    srcSet: `${small} 180w, ${src} ${width}w`,
    small,
    width,
    height,
    onCard: [left, top, onCard],
  }
}

function build(key: ArtKey): SportArt {
  return {
    key,
    hero: picture(`${key}-hero`, 1280, 1984, 896),
    thumb: file(`${key}-card-400`),
    ball: key === 'all' ? null : ballOf(key),
    court: key === 'all' ? null : picture(`${key}-court`, 460, 920, 600),
    front: FRONT[key] ?? null,
    roll: key === 'football' ? `/sport/football-roll.${VERSION}.mp4` : null,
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

export type SportColors = Record<'--k' | '--tint' | '--deep' | '--tone', string>

/**
 * A sport's colours as CSS variables: `--k` the dark hue under white text on a picture, `--tint` a
 * card's body, `--deep` the shade over a court, `--tone` the time, icons and button on the body
 * (the deep colour, or the pale tint in the dark theme).
 */
export function sportColors(sport: string | null): SportColors {
  const { key } = sportArt(sport)
  const id = key === 'all' ? 'other' : key
  return {
    '--k': `hsl(var(--scrim-${id}))`,
    '--tint': `hsl(var(--tint-${id}))`,
    '--deep': `hsl(var(--deep-${id}))`,
    '--tone': `hsl(var(--tone-${id}))`,
  }
}
