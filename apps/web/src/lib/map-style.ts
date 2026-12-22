import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl'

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
] as const
export type MapColorToken = (typeof MAP_COLOR_TOKENS)[number]
export type MapColors = Record<MapColorToken, string>

/** "220 20% 95%" (a token's HSL channels) -> "hsl(220, 20%, 95%)", which MapLibre parses. */
export function tokenColor(channels: string, alpha = 1): string {
  const [h, s, l] = channels.trim().split(/\s+/)
  if (!h || !s || !l) return 'transparent'
  return alpha === 1 ? `hsl(${h}, ${s}, ${l})` : `hsla(${h}, ${s}, ${l}, ${alpha})`
}

/** Reads the `--map-*` tokens as they apply to `el` (theme included). */
export function readMapColors(el: Element): MapColors {
  const css = getComputedStyle(el)
  return Object.fromEntries(
    MAP_COLOR_TOKENS.map((t) => [t, tokenColor(css.getPropertyValue(`--map-${t}`))]),
  ) as MapColors
}

const REGULAR = ['Noto Sans Regular']
const BOLD = ['Noto Sans Bold']

/** Vietnamese names are the OSM `name`; English readers get `name:en` when it exists. */
function labelField(locale: string): ExpressionSpecification {
  return locale === 'en'
    ? ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']]
    : ['coalesce', ['get', 'name'], ['get', 'name:latin']]
}

const zoomed = (pairs: [number, number][]): ExpressionSpecification =>
  ['interpolate', ['exponential', 1.5], ['zoom'], ...pairs.flat()] as ExpressionSpecification

export function buildMapStyle(
  colors: MapColors,
  opts: { locale: string; tilesUrl?: string; glyphsUrl?: string },
): StyleSpecification {
  const c = colors
  const text = labelField(opts.locale)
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
        filter: ['all', ['<=', ['get', 'admin_level'], 6], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': c.boundary, 'line-dasharray': [2, 2], 'line-width': 0.8 },
      },
      {
        id: 'label-water',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'water_name',
        layout: { 'text-field': text, 'text-font': REGULAR, 'text-size': 11 },
        paint: { 'text-color': c.label, 'text-halo-color': c['label-halo'], 'text-halo-width': 1 },
      },
      {
        id: 'label-road',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'transportation_name',
        minzoom: 14,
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
        filter: ['match', ['get', 'class'], ['suburb', 'quarter', 'neighbourhood'], true, false],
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
        filter: ['match', ['get', 'class'], ['city', 'town'], true, false],
        layout: {
          'text-field': text,
          'text-font': BOLD,
          'text-size': zoomed([
            [6, 11],
            [12, 15],
          ]),
        },
        paint: {
          'text-color': c.label,
          'text-halo-color': c['label-halo'],
          'text-halo-width': 1.5,
        },
      },
    ],
  }
}
