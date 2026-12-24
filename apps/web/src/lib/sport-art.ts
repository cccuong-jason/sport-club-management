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

/** The landing's hero is the page's largest paint, so it has smaller files of its own. */
export type HeroFiles = {
  avifSet: string
  /** Only the part a phone up to 480px wide shows (`data-crop` in sport-art.css), at full detail. */
  phone: { avif: string; webp: string }
}

export type Ball = Picture & {
  /** Where it lies on a game card. */
  onCard: OnCard
}

export type SportArt = {
  /** `all` is the picture with every ball: a sport without its own render, or no sport at all. */
  key: ArtKey
  hero: Picture & { files?: HeroFiles }
  /** The upright render, cropped small: tiles and thumbnails. */
  thumb: string
  /** The ball alone, on nothing; null for a sport without its own render. */
  ball: Ball | null
  /** The court without its ball, seen by the same camera; null as above. */
  court: Picture | null
  /** The court again, taller: the picture of a game card; null as above. */
  plate: (Picture & { onCard: OnCard }) | null
  /** The ball's outline in the hero, as a CSS clip-path: it lies over the giant time. */
  front: string | null
  /** The ball rolling in (football only). */
  roll: string | null
}

const file = (name: string, type = 'webp') => `/sport/${name}.${VERSION}.${type}`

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
  football: { cutout: [350, 350], ball: [16, 61, 126], plate: [-39, -26, 331] },
  futsal: { cutout: [350, 350], ball: [16, 61, 126], plate: [-39, -26, 331] },
  volleyball: { cutout: [350, 350], ball: [16, 61, 126], plate: [-39, -26, 331] },
  basketball: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  badminton: { cutout: [418, 388], ball: [17, 57, 176], plate: [-120, -14, 386] },
  pickleball: { cutout: [350, 350], ball: [3, 67, 147], plate: [-60, -34, 386] },
  tennis: { cutout: [393, 392], ball: [-6, 58, 165], plate: [-60, -34, 386] },
  'table-tennis': { cutout: [605, 566], ball: [12, 64, 175], plate: [-17, -6, 267] },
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

const ALL_HERO: HeroFiles = {
  avifSet: `${file('all-hero-1440', 'avif')} 1440w, ${file('all-hero-1984', 'avif')} 1984w`,
  phone: { avif: file('all-hero-phone', 'avif'), webp: file('all-hero-phone') },
}

function build(key: ArtKey): SportArt {
  return {
    key,
    hero: {
      ...picture(`${key}-hero`, 1280, 1984, 896),
      files: key === 'all' ? ALL_HERO : undefined,
    },
    thumb: file(`${key}-card-400`),
    ball: key === 'all' ? null : ballOf(key),
    court: key === 'all' ? null : picture(`${key}-court`, 460, 920, 600),
    plate:
      key === 'all'
        ? null
        : { ...picture(`${key}-plate`, 460, 800, 783), onCard: CARDS[key].plate },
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
