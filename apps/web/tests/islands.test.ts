import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { SymbolLayerSpecification } from 'maplibre-gl'
import { ARCHIPELAGOS, SEA } from '@/lib/islands'
import type { MapBox } from '@/lib/map-box'
import {
  buildMapStyle,
  keepImage,
  MAP_COLOR_TOKENS,
  type MapColors,
  type MapOverlay,
} from '@/lib/map-style'
import { tokenColor } from '@/lib/token-color'

/* Hoang Sa and Truong Sa (ADR 0097), with the filters run by MapLibre's own reader of styles. */

const inMaplibre = createRequire(
  realpathSync(join(__dirname, '../node_modules/maplibre-gl/package.json')),
)
type Feature = { type: 1 | 2 | 3; properties: object; geometry: { x: number; y: number }[][] }
type Spec = {
  validateStyleMin: (style: unknown) => { message: string }[]
  featureFilter: (
    filter: unknown,
    rootKey: string,
  ) => { filter: (at: { zoom: number }, feature: Feature, tile: object) => boolean }
}
const spec = inMaplibre('@maplibre/maplibre-gl-style-spec') as Spec

const colors = Object.fromEntries(
  MAP_COLOR_TOKENS.map((t, i) => [t, tokenColor(`${i * 10} 20% 50%`)]),
) as MapColors
const LOCALES = ['vi', 'en'] as const
const styleOf = (locale: string, over: MapOverlay = {}) =>
  buildMapStyle(colors, { locale, ...over })

type At = [lng: number, lat: number]
/** Is a feature of the base map drawn by this layer? It lies in the tile of its first point. */
function shows(layer: { filter?: unknown }, points: At[], properties: object, z = 8) {
  const world = ([lng, lat]: At) => {
    const r = (lat * Math.PI) / 180
    return [
      ((lng + 180) / 360) * 2 ** z,
      ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z,
    ] as const
  }
  const [x, y] = world(points[0]!).map(Math.floor) as [number, number]
  const geometry = [
    points.map((p) => {
      const [wx, wy] = world(p)
      return { x: Math.round((wx - x) * 8192), y: Math.round((wy - y) * 8192) }
    }),
  ]
  return spec
    .featureFilter(layer.filter, 'layers[0].filter')
    .filter({ zoom: z }, { type: points.length > 1 ? 2 : 1, properties, geometry }, { z, x, y })
}

const base = (locale: string) =>
  styleOf(locale).layers.filter(
    (l): l is SymbolLayerSpecification => l.type === 'symbol' && l.source === 'omt',
  )
const layer = (id: string) => styleOf('vi').layers.find((l) => l.id === id) as { filter?: unknown }
/** What a layer of names asks for, so that only the place decides. */
const KINDS = ['city', 'town', 'suburb', 'quarter', 'neighbourhood', 'sea', 'strait', 'minor']

const boundary = JSON.parse(
  readFileSync(join(__dirname, '../../../packages/crawler/config/vietnam-boundary.json'), 'utf8'),
) as {
  polygons: [lat: number, lng: number][][]
  islands: { name: string; lat: number; lng: number }[]
  archipelagos: { bbox: { south: number; west: number; north: number; east: number } }[]
}
const holds = (b: MapBox, lng: number, lat: number) =>
  lng >= b.minLng && lng <= b.maxLng && lat >= b.minLat && lat <= b.maxLat

test('the silent boxes hold the archipelagos, and neither the mainland nor another island', () => {
  boundary.archipelagos.forEach(({ bbox: b }, i) => {
    const { box } = ARCHIPELAGOS[i]!
    expect(holds(box, b.west, b.south) && holds(box, b.east, b.north)).toBe(true)
  })
  const phuQuy = { name: 'Phu Quy', lat: 10.53, lng: 108.93 }
  for (const box of [...ARCHIPELAGOS.map((a) => a.box), SEA.box]) {
    for (const [lat, lng] of boundary.polygons.flat()) expect(holds(box, lng, lat)).toBe(false)
    for (const { name, lat, lng } of [...boundary.islands, phuQuy])
      expect(holds(box, lng, lat), name).toBe(false)
  }
})

test('MapLibre accepts the style, in both languages', () => {
  for (const locale of LOCALES) expect(spec.validateStyleMin(styleOf(locale))).toEqual([])
})

test('no layer of the base map can name anything there, at any zoom', () => {
  // Where the map data of Dec 2026 puts Chinese units and shoals, and the corners of the boxes.
  const there: At[] = [
    [112.33, 16.83],
    [112.27, 16.98],
    [111.7, 16.58],
    [112.5, 16.05],
    [112.47, 15.49],
    [112.27, 15],
    [112.89, 9.55],
    [114.07, 10.91],
    [114.29, 9.71],
    [110.52, 10.68],
    ...ARCHIPELAGOS.flatMap(({ box: b }): At[] => [
      [b.minLng + 0.05, b.minLat + 0.05],
      [b.maxLng - 0.05, b.maxLat - 0.05],
    ]),
  ]
  for (const locale of LOCALES) {
    expect(base(locale).length).toBeGreaterThan(3)
    for (const l of base(locale))
      for (const at of there)
        for (const z of [5, 8, 11, 14])
          for (const kind of KINDS) {
            const names = { class: kind, name: 'X', 'name:vi': 'X', 'name:latin': 'X' }
            expect(shows(l, [at], names, z), `${l.id} ${at} z${z} ${kind}`).toBe(false)
          }
  }
  // The mainland keeps its names.
  const town = { class: 'city', name: 'X' }
  for (const at of [
    [108.22, 16.06],
    [109.19, 12.24],
    [103.97, 10.22],
  ] as At[])
    expect(shows(layer('label-place-major'), [at], town)).toBe(true)
})

test('the sea has our name only', () => {
  expect(shows(layer('label-water'), [[115, 14.99]], { class: 'sea', name: 'X' })).toBe(false)
  expect(shows(layer('label-water'), [[107.37, 19.52]], { class: 'bay', name: 'X' })).toBe(true)
})

test('no claim and no line around the islands is drawn; other borders are', () => {
  const border = layer('boundary')
  const near: At[] = [
    [114.29, 10.33],
    [114.43, 10.44],
  ]
  expect(shows(border, near, { admin_level: 2, disputed: 0, maritime: 0 })).toBe(false)
  // One that only reaches in.
  const across: At[] = [
    [116.3, 11],
    [116.6, 11],
  ]
  expect(shows(border, across, { admin_level: 3, disputed: 0, maritime: 0 })).toBe(false)
  const far: At[] = [
    [105.2, 20],
    [105.3, 20.1],
  ]
  const plain = { admin_level: 2, disputed: 0, maritime: 0 }
  expect(shows(border, far, plain)).toBe(true)
  expect(shows(border, far, { ...plain, disputed: 1 })).toBe(false)
  expect(shows(border, far, { ...plain, claimed_by: 'X' })).toBe(false)
  expect(shows(border, far, { ...plain, maritime: 1 })).toBe(false)
})

test('our names stand there in both languages, at every zoom, over a dimmed area', () => {
  for (const locale of LOCALES) {
    const style = styleOf(locale, {
      area: {
        polygons: [
          [
            [
              [108, 16],
              [108.2, 16],
              [108.2, 16.1],
              [108, 16],
            ],
          ],
        ],
        around: [],
      },
      keep: [{ at: [108, 16], image: keepImage([8, 8]).id }],
    })
    const ids = style.layers.map((l) => l.id)
    const ours = ['islands-near', 'islands-again', 'sea-name', 'islands-name']
    for (const id of ours) expect(ids.indexOf(id)).toBeGreaterThan(ids.indexOf('area-veil'))
    expect(ids.at(-1)).toBe('keep')
    const named = JSON.stringify([style.sources['islands'], style.sources['islands-area']])
    for (const a of ARCHIPELAGOS)
      expect(named.split(JSON.stringify(a.name[locale])).length).toBeGreaterThan(100)
    expect(named).toContain(JSON.stringify(SEA.name[locale]))
    const [near, again, sea, far] = ours.map(
      (id) => style.layers.find((l) => l.id === id) as SymbolLayerSpecification,
    )
    // One takes over where the other ends, and nothing hides the far ones.
    expect(far!.maxzoom).toBe(again!.minzoom)
    expect(again!.maxzoom).toBe(near!.minzoom)
    for (const l of [sea!, far!]) expect(l.layout!['text-allow-overlap']).toBe(true)
  }
  for (const a of ARCHIPELAGOS) {
    expect(a.name.en).toContain('(Viet Nam)')
    expect(a.name.vi).toContain('(Vi\u1ec7t Nam)')
  }
})
