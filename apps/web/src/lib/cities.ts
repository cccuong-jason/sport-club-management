import { CITY_SHAPES } from './city-shapes'
import type { Point } from './distance'
import type { Area, CityId } from './finder'
import { MAP_CITIES } from './games-map'

/*
 * The cities and areas a visitor can name (ADR 0063). Server side only: it holds the drawings. The
 * areas of a drawn city are its former districts, which people still say; elsewhere it is the city.
 * Names are messages (`Areas.names`).
 */

export type DrawnCity = keyof typeof CITY_SHAPES
export const DRAWN = Object.keys(CITY_SHAPES) as DrawnCity[]
export const isDrawn = (city: CityId): city is DrawnCity => city in CITY_SHAPES

export type CityBox = {
  box: { n: number; s: number; w: number; e: number }
  /** The drawing's size, in its own units of 50 m. */
  width: number
  height: number
}

export const AREAS: Area[] = [
  ...DRAWN.flatMap((city) =>
    Object.entries(CITY_SHAPES[city].areas).map(([id, { lat, lng }]) => ({ id, city, lat, lng })),
  ),
  ...MAP_CITIES.filter(({ id }) => !(id in CITY_SHAPES)).map(({ id, centre }) => ({
    id,
    city: 'elsewhere' as const,
    ...centre,
  })),
]

/** Accents, case and spaces aside: "Quan 7" is `quan-7`. */
const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\u0111/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')

/** How an address names a drawn city. */
const NAMED: Record<DrawnCity, RegExp> = {
  'ho-chi-minh-city': /ho-chi-minh|hcm|sai-gon/,
  'ha-noi': /ha-noi|hanoi/,
}

/**
 * The city and area of a game, from its position or else its address; null where neither says. A
 * district's name alone is not enough: many towns share them.
 */
export function placeOf(venue: {
  location: Point | null
  address: string | null
  district: string | null
}): { city: CityId | null; area: string | null } {
  const { location: at, address, district } = venue
  const written = address ? slug(address) : ''
  // An area may stand in the address without "district" before it: a whole part is its name.
  const parts = (address ?? '').split(',').map((p) => slug(p.trim()))
  const names = [district ? slug(district) : '', ...parts.reverse()]
  const city: CityId | null = at
    ? (DRAWN.find((id) => {
        const { n, s, w, e } = CITY_SHAPES[id].box
        return at.lat <= n && at.lat >= s && at.lng >= w && at.lng <= e
      }) ?? 'elsewhere')
    : (DRAWN.find((id) => NAMED[id].test(written)) ??
      (AREAS.some((a) => a.city === 'elsewhere' && names.includes(a.id)) ? 'elsewhere' : null))
  const areas = AREAS.filter((a) => a.city === city)
  const area = names.map((n) => areas.find((a) => a.id === n)).find(Boolean)
  return { city, area: area ? area.id : null }
}

/** The centre of an area or of a whole city, by id. */
export const centreOf = (id: string | undefined): Point | null => {
  const at = AREAS.find((a) => a.id === id) ?? MAP_CITIES.find((c) => c.id === id)?.centre
  return at ? { lat: at.lat, lng: at.lng } : null
}
