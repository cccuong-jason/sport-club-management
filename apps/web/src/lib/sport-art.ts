/*
 * The pictures of visual system v9 (DESIGN.md section 9, ADR 0059): one Blender render of each
 * sport's ball on its court (design/3d), as a wide hero and an upright card. Pure data, safe in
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

export type SportArt = {
  /** `all` is the picture with every ball: a sport without its own render, or no sport at all. */
  key: ArtKey
  hero: Picture
  card: Picture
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

function build(key: ArtKey): SportArt {
  return {
    key,
    hero: picture(`${key}-hero`, 1280, 1984, 896),
    card: picture(`${key}-card`, 400, 720, 939),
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

/** The sport's dark hue as `--k`, which every scrim and see-through button is mixed from. */
export function scrim(sport: string | null): Record<'--k', string> {
  const { key } = sportArt(sport)
  return { '--k': `hsl(var(--scrim-${key === 'all' ? 'other' : key}))` }
}
