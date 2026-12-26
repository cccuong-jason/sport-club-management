import { z } from 'zod'
import { Id } from './common'
import { ProvinceId } from './player-card'
import { LatLng } from './venues'

/*
 * Areas on the map and the way to a pitch (ADR 0067): the provinces, wards, communes and special
 * zones of July 2025 by their GSO code, with OpenStreetMap's outline where it has one, and a route
 * from our own router. Public data; the caller's position is never kept.
 */

/** GSO code of each province; its units have five digits of their own. */
export const PROVINCE_CODES: Record<ProvinceId, string> = {
  'ha-noi': '01',
  'cao-bang': '04',
  'tuyen-quang': '08',
  'dien-bien': '11',
  'lai-chau': '12',
  'son-la': '14',
  'lao-cai': '15',
  'thai-nguyen': '19',
  'lang-son': '20',
  'quang-ninh': '22',
  'bac-ninh': '24',
  'phu-tho': '25',
  'hai-phong': '31',
  'hung-yen': '33',
  'ninh-binh': '37',
  'thanh-hoa': '38',
  'nghe-an': '40',
  'ha-tinh': '42',
  'quang-tri': '44',
  hue: '46',
  'da-nang': '48',
  'quang-ngai': '51',
  'gia-lai': '52',
  'khanh-hoa': '56',
  'dak-lak': '66',
  'lam-dong': '68',
  'dong-nai': '75',
  'ho-chi-minh-city': '79',
  'tay-ninh': '80',
  'dong-thap': '82',
  'vinh-long': '86',
  'an-giang': '91',
  'can-tho': '92',
  'ca-mau': '96',
}

export const AreaCode = z.string().regex(/^(\d{2}|\d{5})$/, 'Expected a GSO code: 2 or 5 digits')
export type AreaCode = z.infer<typeof AreaCode>

export const MapAreaKind = z.enum(['province', 'ward', 'commune', 'special_zone'])
export type MapAreaKind = z.infer<typeof MapAreaKind>

export const AreaBox = z.object({
  minLat: z.number(),
  minLng: z.number(),
  maxLat: z.number(),
  maxLng: z.number(),
})
export type AreaBox = z.infer<typeof AreaBox>

/** An area's shape as a small drawing: an SVG path in a box of `width` by `height`. */
export const AreaMark = z.object({
  path: z.string().regex(/^[MLZ\d ]*$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
})
export type AreaMark = z.infer<typeof AreaMark>

export const AreaSummary = z.object({
  code: AreaCode,
  kind: MapAreaKind,
  provinceId: ProvinceId,
  /** Official name without its kind. Empty for a province: its name is a message key. */
  name: z.string(),
  /** What to frame: the main land, without far islands. Null when OSM has no outline. */
  frame: AreaBox.nullable(),
  mark: AreaMark.nullable(),
})
export type AreaSummary = z.infer<typeof AreaSummary>

export const AreaListQuery = z.object({
  /** The units of this province; without it, the 34 provinces. */
  province: ProvinceId.optional(),
})

export const AreaList = z.object({ items: z.array(AreaSummary) })
export type AreaList = z.infer<typeof AreaList>

export const OSM_ATTRIBUTION = {
  text: '\u00a9 OpenStreetMap contributors',
  license: 'ODbL-1.0',
  url: 'https://www.openstreetmap.org/copyright',
} as const

const Position = z.tuple([z.number(), z.number()])

export const AreaOutline = AreaSummary.extend({
  /** The data's version: a link that carries it (`v`) may be cached for good. */
  version: z.string(),
  /** GeoJSON MultiPolygon coordinates ([lng, lat]), or null: never a guessed shape. */
  polygons: z.array(z.array(z.array(Position))).nullable(),
  /** The neighbours' own borders, each once (GeoJSON MultiLineString coordinates). */
  around: z.array(z.array(Position)),
  /** Areas that share a border, the longest first. */
  neighbours: z.array(AreaSummary.pick({ code: true, kind: true, name: true, mark: true })),
  attribution: z.object({ text: z.string(), license: z.string(), url: z.string() }),
})
export type AreaOutline = z.infer<typeof AreaOutline>

// ---------------------------------------------------------------------------
// The way to a pitch

/** Decimals a caller's position may have: about 110 m. Finer ones are refused, not rounded. */
export const ROUTE_FROM_DECIMALS = 3

const coarse = (min: number, max: number) =>
  z
    .number()
    .min(min)
    .max(max)
    .refine(
      (v) => Number(v.toFixed(ROUTE_FROM_DECIMALS)) === v,
      `Expected at most ${ROUTE_FROM_DECIMALS} decimals`,
    )

export const RouteInput = z.strictObject({
  /** Where to start, in Vietnam, rounded by the client. Used for this answer only. */
  from: z.strictObject({ lat: coarse(8, 24), lng: coarse(102, 118) }),
  /** Where to go, by id: the server looks the position up, so this routes to pitches only. */
  to: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('game'),
      id: Id,
      /** For an unlisted game. */
      shareToken: z.string().min(16).max(64).optional(),
    }),
    z.strictObject({ kind: z.literal('venue'), id: Id }),
  ]),
})
export type RouteInput = z.infer<typeof RouteInput>

/** How a road is entered. */
export const RouteTurn = z.enum(['straight', 'left', 'right', 'back'])
export type RouteTurn = z.infer<typeof RouteTurn>

export const RouteView = z.object({
  metres: z.number().int().nonnegative(),
  /** [lng, lat], along the roads. */
  line: z.array(Position).min(2),
  /** The main roads in order; small pieces are counted with the road before them. */
  roads: z.array(
    z.object({ name: z.string(), metres: z.number().int().positive(), turn: RouteTurn }),
  ),
  to: LatLng,
  attribution: z.object({ text: z.string(), license: z.string(), url: z.string() }),
})
export type RouteView = z.infer<typeof RouteView>

/** Specific problem codes of the route endpoint. */
export const RouteProblemCode = z.enum([
  /** No router configured, or it is down or slow. */
  'router_unavailable',
  /** The router knows no way between the two. */
  'no_route',
  /** The game or venue has no position. */
  'destination_unplaced',
])
export type RouteProblemCode = z.infer<typeof RouteProblemCode>
