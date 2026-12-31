import { CREAM, INK, makeColours, SUN, type CardColours } from './colour'

/* The six designs in their own colours. A colour the player picked takes the place of all of them. */

export type Design =
  'home_ground' | 'floodlights' | 'afternoon_sun' | 'rainy_season' | 'around_town' | 'hundred'

/** Upper and lower part of the first design: the ground of the sport. */
const GROUNDS: Record<string, readonly [string, string, string]> = {
  football: ['#1e5420', '#2d7a35', '#1a481c'],
  futsal: ['#1b4f86', '#2a6cb0', '#174473'],
  badminton: ['#0f5b52', '#0b7468', '#0c4e46'],
  pickleball: ['#123f96', '#1657c9', '#0f3681'],
  basketball: ['#7a3a10', '#a3521b', '#69310d'],
  volleyball: ['#6d4a07', '#85600a', '#5e4006'],
  tennis: ['#7a1f12', '#a8321f', '#691a0f'],
  table_tennis: ['#17301f', '#28503a', '#13281a'],
}

const OWN: Record<Exclude<Design, 'home_ground'>, CardColours> = {
  floodlights: {
    base: '#14251a',
    field: '#1f4a2b',
    ink: CREAM,
    accent: SUN,
    fieldInk: CREAM,
    best: SUN,
    tint: '#0f1d14',
  },
  afternoon_sun: {
    base: SUN,
    field: '#fb5229',
    ink: INK,
    accent: '#a82c10',
    fieldInk: '#13281a',
    best: CREAM,
    tint: '#ffd566',
  },
  rainy_season: {
    base: '#8fc7ea',
    field: '#1c5f94',
    ink: INK,
    accent: INK,
    fieldInk: CREAM,
    best: SUN,
    tint: '#b5daf1',
  },
  around_town: {
    base: '#e6ecd2',
    field: '#1c6b34',
    ink: INK,
    accent: '#c93a18',
    fieldInk: CREAM,
    best: SUN,
    tint: CREAM,
  },
  hundred: {
    base: '#ff7a4f',
    field: INK,
    ink: INK,
    accent: INK,
    fieldInk: CREAM,
    best: SUN,
    tint: '#ff9470',
  },
}

export function coloursOf(
  design: Design,
  sport: string,
  own: { hue: number; depth: number } | null,
): CardColours {
  if (own) return makeColours(own.hue, own.depth)
  if (design !== 'home_ground') return OWN[design]
  const [base, field, tint] = GROUNDS[sport] ?? GROUNDS.football!
  return { base, field, tint, ink: CREAM, accent: SUN, fieldInk: CREAM, best: SUN }
}
