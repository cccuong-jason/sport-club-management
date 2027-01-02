import type { AreaOutline, RouteView } from '@scm/contract'
import type {
  ExpressionSpecification,
  GeoJSONSourceSpecification,
  StyleSpecification,
} from 'maplibre-gl'
import { ARCHIPELAGOS, nameIn, ringOf, SEA } from './islands'
import type { MapBox } from './map-box'
import { tokenColor } from './token-color'

/*
 * The Games map's base style (ADR 0055): OpenFreeMap vector tiles (OpenMapTiles schema, no
 * key) drawn in our own colours. Every colour is a `--map-*` token from styles/tokens.css,
 * read at runtime, so light and dark follow the theme like the rest of the app. Roads, water,
 * parks and labels are muted; points of interest are left out, so only our pins carry colour.
 * Never tile.openstreetmap.org (its usage policy forbids app traffic).
 */

/** OpenFreeMap's TileJSON for the planet (OpenMapTiles schema). */
export const MAP_TILES_URL = 'https://tiles.openfreemap.org/planet'
export const MAP_GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'
/** Every host the map loads from: e2e stubs these, the ADR lists them. */
export const MAP_HOSTS = ['tiles.openfreemap.org'] as const

export const MAP_COLOR_TOKENS = [
  'land',
  'water',
  'park',
  'building',
  'road',
  'road-major',
  'road-casing',
  'boundary',
  'label',
  'label-halo',
  'me',
  'veil',
  'area',
  'area-casing',
] as const
export type MapColorToken = (typeof MAP_COLOR_TOKENS)[number]
export type MapColors = Record<MapColorToken, string>

/** Reads the `--map-*` tokens as they apply to `el` (theme included). */
export function readMapColors(el: Element): MapColors {
  const css = getComputedStyle(el)
  return Object.fromEntries(
    MAP_COLOR_TOKENS.map((t) => [t, tokenColor(css.getPropertyValue(`--map-${t}`))]),
  ) as MapColors
}

/** What lies on the base map (ADR 0067): a chosen area's outline, and the way to a pitch. */
export type MapOverlay = {
  area?: Pick<AreaOutline, 'polygons' | 'around'> | null
  /** [lng, lat], along the roads. */
  line?: RouteView['line'] | null
  /** The room each marker takes, by its `keepImage`: the map's own names stay out of it. */
  keep?: { at: [number, number]; image: string }[]
}

/** A clear picture of a marker's size, for `keep`. */
export const keepImage = ([width, height]: [number, number]) => ({
  id: `keep-${width}x${height}`,
  data: { width, height, data: new Uint8Array(width * height * 4) },
})

type Geo = Extract<GeoJSONSourceSpecification['data'], { type: 'Feature' }>
const geojson = (geometry: Geo['geometry']): GeoJSONSourceSpecification => ({
  type: 'geojson',
  data: { type: 'Feature', properties: {}, geometry },
  // Borders are drawn as they are: a simplified one would part from its neighbour's.
  tolerance: 0.1,
})
/** Well past Vietnam and its islands on every side: the dim has no edge in view. */
const EVERYWHERE = [
  [60, -40],
  [150, -40],
  [150, 60],
  [60, 60],
  [60, -40],
]

/** The overlay's sources and layers: everything but the area dimmed, its neighbours' faint lines, its border. */
function overlayOf(
  c: MapColors,
  { area, line, keep }: MapOverlay,
): Pick<StyleSpecification, 'sources' | 'layers'> {
  const sources: StyleSpecification['sources'] = {}
  const layers: StyleSpecification['layers'] = []
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const
  const stroke = (id: string, source: string, color: string, width: number, opacity = 1) =>
    layers.push({
      id,
      type: 'line',
      source,
      layout: round,
      paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity },
    })
  if (area?.polygons) {
    const { polygons } = area
    sources['area'] = geojson({ type: 'MultiPolygon', coordinates: polygons })
    sources['area-around'] = geojson({ type: 'MultiLineString', coordinates: area.around })
    sources['area-veil'] = geojson({
      type: 'MultiPolygon',
      // The area is a hole in the dim; a hole in the area is dimmed like the rest.
      coordinates: [
        [EVERYWHERE, ...polygons.flatMap(([outer]) => (outer ? [outer] : []))],
        ...polygons.flatMap(([, ...holes]) => holes.map((h) => [h])),
      ],
    })
    layers.push({
      id: 'area-veil',
      type: 'fill',
      source: 'area-veil',
      paint: { 'fill-color': c.veil, 'fill-opacity': 0.42, 'fill-antialias': false },
    })
    stroke('area-around', 'area-around', c['area-casing'], 1.2, 0.55)
    stroke('area-casing', 'area', c['area-casing'], 9)
    stroke('area-line', 'area', c.area, 4.5)
  }
  if (line) {
    sources['way'] = geojson({ type: 'LineString', coordinates: line })
    stroke('way-casing', 'way', c['area-casing'], 13)
    stroke('way-line', 'way', c.area, 7)
    // The pitch itself: the ball stands beside it (lib/way-end).
    sources['way-end'] = geojson({ type: 'Point', coordinates: line.at(-1)! })
    layers.push({
      id: 'way-end',
      type: 'circle',
      source: 'way-end',
      paint: {
        'circle-radius': 7,
        'circle-color': c['area-casing'],
        'circle-stroke-color': c.area,
        'circle-stroke-width': 5,
      },
    })
  }
  if (keep?.length) {
    sources['keep'] = {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: keep.map(({ at, image }) => ({
          type: 'Feature',
          properties: { image },
          geometry: { type: 'Point', coordinates: at },
        })),
      },
    }
    // The last layer has the first claim to its room.
    layers.push({
      id: 'keep',
      type: 'symbol',
      source: 'keep',
      layout: { 'icon-image': ['get', 'image'], 'icon-allow-overlap': true },
    })
  }
  return { sources, layers }
}

/** Numbered quarters ("Khu pho 3") name nothing a player looks for, and there are thousands. */
const NUMBERED_QUARTER = 'Khu ph\u1ed1'

const REGULAR = ['Noto Sans Regular']
const BOLD = ['Noto Sans Bold']

/**
 * A name in the reader's language, else in Latin letters, else as it is when it has no other script in it. One
 * that exists in another script only is not shown.
 */
function labelField(locale: string): ExpressionSpecification {
  return [
    'coalesce',
    ['get', locale === 'en' ? 'name:en' : 'name:vi'],
    ['get', 'name:latin'],
    ['case', ['has', 'name:nonlatin'], '', ['coalesce', ['get', 'name'], '']],
  ]
}

const OVER_ISLANDS = {
  type: 'MultiPolygon' as const,
  coordinates: ARCHIPELAGOS.map(({ box }) => [ringOf(box)]),
}
/** For every label of the base map: none on Hoang Sa or Truong Sa (lib/islands.ts). */
const OFF_ISLANDS: ExpressionSpecification = ['!', ['within', OVER_ISLANDS]]
/** The sea and its ridges, whose names in the data are not ours. */
const OFF_OUR_SEA: ExpressionSpecification = [
  '!',
  ['within', { type: 'Polygon', coordinates: [ringOf(SEA.box)] }],
]

/** Our own names of the two archipelagos and the sea. Nothing hides them at a low zoom. */
function islandNames(c: MapColors, locale: string): Pick<StyleSpecification, 'sources' | 'layers'> {
  const point = (kind: string, at: [number, number], name: string) => ({
    type: 'Feature' as const,
    properties: { kind, name },
    geometry: { type: 'Point' as const, coordinates: at },
  })
  const paint = {
    'text-color': c.label,
    'text-halo-color': c['label-halo'],
    'text-halo-width': 1.5,
  }
  const layout = { 'text-field': ['get', 'name'] as ExpressionSpecification, 'text-font': BOLD }
  return {
    sources: {
      islands: {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [
            ...ARCHIPELAGOS.map((a) => point('islands', a.at, nameIn(a.name, locale))),
            ...ARCHIPELAGOS.flatMap((a) =>
              gridIn(a.box).map((at) => point('again', at, nameIn(a.name, locale))),
            ),
            point('sea', SEA.at, nameIn(SEA.name, locale)),
          ],
        },
      },
      'islands-area': {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: ARCHIPELAGOS.map((a) => ({
            type: 'Feature',
            properties: { name: nameIn(a.name, locale) },
            geometry: { type: 'Polygon', coordinates: [ringOf(a.box)] },
          })),
        },
      },
    },
    layers: [
      {
        id: 'islands-near',
        type: 'symbol',
        source: 'islands-area',
        // One in each tile of the area.
        minzoom: ISLANDS_CLOSE,
        layout: { ...layout, 'text-size': 13, 'text-padding': 60 },
        paint,
      },
      {
        id: 'islands-again',
        type: 'symbol',
        source: 'islands',
        // The one point would be out of view: as many as have room, so that a phone shows one too.
        minzoom: ISLANDS_NEAR,
        maxzoom: ISLANDS_CLOSE,
        filter: ['==', ['get', 'kind'], 'again'],
        layout: { ...layout, 'text-size': 13, 'text-padding': 80 },
        paint,
      },
      {
        id: 'sea-name',
        type: 'symbol',
        source: 'islands',
        filter: ['==', ['get', 'kind'], 'sea'],
        layout: {
          ...layout,
          'text-font': REGULAR,
          'text-size': 14,
          'text-letter-spacing': 0.15,
          'text-allow-overlap': true,
        },
        paint,
      },
      {
        id: 'islands-name',
        type: 'symbol',
        source: 'islands',
        maxzoom: ISLANDS_NEAR,
        filter: ['==', ['get', 'kind'], 'islands'],
        layout: { ...layout, 'text-size': 12, 'text-allow-overlap': true },
        paint,
      },
    ],
  }
}
/** From this zoom on an archipelago is wider than the screen. */
const ISLANDS_NEAR = 8
/** And from here on the points of `gridIn` are further apart than a screen. */
const ISLANDS_CLOSE = 11
function gridIn(b: MapBox, step = 0.25) {
  const points: [number, number][] = []
  for (let lng = b.minLng + step; lng < b.maxLng; lng += step)
    for (let lat = b.minLat + step; lat < b.maxLat; lat += step) points.push([lng, lat])
  return points
}

const zoomed = (pairs: [number, number][]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.5], ['zoom'], ...pairs.flat()] as ExpressionSpecification

export function buildMapStyle(
  colors: MapColors,
  opts: { locale: string; tilesUrl?: string; glyphsUrl?: string } & MapOverlay,
): StyleSpecification {
  const c = colors
  const over = overlayOf(c, opts)
  const text = labelField(opts.locale)
  const islands = islandNames(c, opts.locale)
  const minor = ['minor', 'service', 'track']
  const major = ['motorway', 'trunk', 'primary']
  const mid = ['secondary', 'tertiary']
  const roadClass = (classes: string[]): ExpressionSpecification => [
    'match',
    ['get', 'class'],
    classes,
    true,
    false,
  ]
  return {
    version: 8,
    name: 'scm-games',
    glyphs: opts.glyphsUrl ?? MAP_GLYPHS_URL,
    sources: {
      omt: {
        type: 'vector',
        url: opts.tilesUrl ?? MAP_TILES_URL,
        attribution:
          '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
          '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> ' +
          'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      },
      ...islands.sources,
      ...over.sources,
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      {
        id: 'park',
        type: 'fill',
        source: 'omt',
        'source-layer': 'park',
        paint: { 'fill-color': c.park },
      },
      {
        id: 'landcover-green',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landcover',
        filter: ['match', ['get', 'class'], ['grass', 'wood', 'farmland'], true, false],
        paint: { 'fill-color': c.park, 'fill-opacity': 0.6 },
      },
      {
        id: 'landuse-pitch',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['pitch', 'stadium', 'playground'], true, false],
        paint: { 'fill-color': c.park },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'omt',
        'source-layer': 'water',
        paint: { 'fill-color': c.water },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'omt',
        'source-layer': 'waterway',
        paint: {
          'line-color': c.water,
          'line-width': zoomed([
            [10, 0.5],
            [16, 3],
          ]),
        },
      },
      {
        id: 'building',
        type: 'fill',
        source: 'omt',
        'source-layer': 'building',
        minzoom: 14,
        paint: { 'fill-color': c.building },
      },
      {
        id: 'road-casing',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        filter: roadClass([...major, ...mid]),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c['road-casing'],
          'line-width': zoomed([
            [8, 1],
            [12, 3],
            [16, 14],
          ]),
        },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 12,
        filter: roadClass(minor),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c.road,
          'line-width': zoomed([
            [12, 0.5],
            [16, 6],
          ]),
        },
      },
      {
        id: 'road-mid',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        filter: roadClass(mid),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c.road,
          'line-width': zoomed([
            [9, 0.5],
            [12, 1.5],
            [16, 10],
          ]),
        },
      },
      {
        id: 'road-major',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        filter: roadClass(major),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c['road-major'],
          'line-width': zoomed([
            [6, 0.5],
            [12, 2],
            [16, 12],
          ]),
        },
      },
      {
        id: 'boundary',
        type: 'line',
        source: 'omt',
        'source-layer': 'boundary',
        filter: [
          'all',
          ['<=', ['get', 'admin_level'], 6],
          ['!=', ['get', 'maritime'], 1],
          // No claim is drawn, and no line at all on our islands.
          ['!=', ['get', 'disputed'], 1],
          ['!', ['has', 'claimed_by']],
          ['>', ['distance', OVER_ISLANDS], 0],
        ],
        paint: { 'line-color': c.boundary, 'line-dasharray': [2, 2], 'line-width': 0.8 },
      },
      {
        id: 'label-water',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'water_name',
        filter: ['all', OFF_ISLANDS, OFF_OUR_SEA],
        layout: { 'text-field': text, 'text-font': REGULAR, 'text-size': 11 },
        paint: { 'text-color': c.label, 'text-halo-color': c['label-halo'], 'text-halo-width': 1 },
      },
      {
        id: 'label-road',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'transportation_name',
        minzoom: 14,
        filter: OFF_ISLANDS,
        layout: {
          'symbol-placement': 'line',
          'text-field': text,
          'text-font': REGULAR,
          'text-size': 10,
        },
        paint: { 'text-color': c.label, 'text-halo-color': c['label-halo'], 'text-halo-width': 1 },
      },
      {
        id: 'label-place-minor',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        minzoom: 11,
        filter: [
          'all',
          OFF_ISLANDS,
          ['match', ['get', 'class'], ['suburb', 'quarter', 'neighbourhood'], true, false],
          ['!', ['in', NUMBERED_QUARTER, ['coalesce', ['get', 'name'], '']]],
        ],
        layout: {
          'text-field': text,
          'text-font': BOLD,
          'text-size': 11,
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
          'text-max-width': 8,
        },
        paint: {
          'text-color': c.label,
          'text-halo-color': c['label-halo'],
          'text-halo-width': 1.2,
          'text-opacity': 0.8,
        },
      },
      {
        id: 'label-place-major',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        filter: ['all', OFF_ISLANDS, ['match', ['get', 'class'], ['city', 'town'], true, false]],
        layout: {
          'text-field': text,
          'text-font': BOLD,
          'text-size': zoomed([
            [6, 11],
            [12, 15],
          ]),
          // Beside a marker that stands on it, rather than under it.
          'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'],
          'text-radial-offset': 3,
          'text-justify': 'auto',
        },
        paint: {
          'text-color': c.label,
          'text-halo-color': c['label-halo'],
          'text-halo-width': 1.5,
        },
      },
      // Over the dim around a chosen area, whose outline may lack them. The markers' room stays last.
      ...over.layers.filter((l) => l.id !== 'keep'),
      ...islands.layers,
      ...over.layers.filter((l) => l.id === 'keep'),
    ],
  }
}
