import { zstdCompressSync } from 'node:zlib'
import type { SchemaElement } from 'hyparquet'
import { parquetWriteBuffer } from 'hyparquet-writer'
import type { WardBoundaries } from '../src/osm-extract/ward-boundaries'
import type { WardUnit } from '../src/wards'
import { fakeFetch, json } from './helpers'

/*
 * A tiny Overture release: invented places in a real GeoParquet-shaped file (nested columns,
 * zstd, one row group per block of rows), and the catalog that leads to it.
 */

/** Vietnamese spellings from code points (ADR 0013). */
export const vi = (s: string) =>
  s.replace(/\{([0-9a-f]{2,4})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))

export type TestPlace = {
  id: string
  name: string | null
  lat: number
  lng: number
  confidence?: number
  /** Taxonomy path, the place's own category last. */
  hierarchy?: string[]
  phones?: string[]
  websites?: string[]
  socials?: string[]
  address?: string | null
  locality?: string | null
  country?: string | null
  status?: string | null
  sources?: { property?: string; dataset: string; license: string | null; record_id?: string }[]
}

export const COURT = ['sports_and_recreation', 'sport_or_fitness_facility', 'sport_court']
export const META = { dataset: 'meta', license: 'CDLA-Permissive-2.0', record_id: 'm1' }

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const str = { type: 'BYTE_ARRAY', converted_type: 'UTF8' } as const
const optional = (name: string, over: Partial<SchemaElement>): SchemaElement => ({
  name,
  repetition_type: 'OPTIONAL',
  ...over,
})
const strings = (name: string): SchemaElement[] => [
  optional(name, { num_children: 1, converted_type: 'LIST' }),
  { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
  optional('element', str),
]
const structs = (name: string, fields: string[]): SchemaElement[] => [
  optional(name, { num_children: 1, converted_type: 'LIST' }),
  { name: 'list', repetition_type: 'REPEATED', num_children: 1 },
  optional('element', { num_children: fields.length }),
  ...fields.map((f) => optional(f, str)),
]
const struct = (name: string, children: SchemaElement[], count: number): SchemaElement[] => [
  optional(name, { num_children: count }),
  ...children,
]

/** The bytes of one part file; each inner array is a row group. */
export function placesFile(groups: TestPlace[][]): ArrayBuffer {
  const rows = groups.flat()
  const col = (name: string, f: (p: TestPlace) => unknown) => ({ name, data: rows.map(f) })
  return parquetWriteBuffer({
    columnData: [
      col('id', (p) => p.id),
      col('confidence', (p) => p.confidence ?? 0.9),
      col('websites', (p) => p.websites ?? null),
      col('emails', () => ['someone@example.test']),
      col('socials', (p) => p.socials ?? null),
      col('phones', (p) => p.phones ?? null),
      col('addresses', (p) => [
        {
          freeform: p.address ?? null,
          locality: p.locality ?? null,
          region: null,
          country: p.country === undefined ? 'VN' : p.country,
        },
      ]),
      col('names', (p) => ({ primary: p.name })),
      col('sources', (p) =>
        (p.sources ?? [META]).map((s) => ({ property: '', record_id: null, ...s })),
      ),
      col('operating_status', (p) => p.status ?? null),
      col('taxonomy', (p) =>
        p.hierarchy ? { primary: p.hierarchy.at(-1), hierarchy: p.hierarchy } : null,
      ),
      col('bbox', (p) => ({ xmin: p.lng, xmax: p.lng, ymin: p.lat, ymax: p.lat })),
    ],
    schema: [
      { name: 'root', num_children: 12 },
      optional('id', str),
      optional('confidence', { type: 'DOUBLE' }),
      ...strings('websites'),
      ...strings('emails'),
      ...strings('socials'),
      ...strings('phones'),
      ...structs('addresses', ['freeform', 'locality', 'region', 'country']),
      ...struct('names', [optional('primary', str)], 1),
      ...structs('sources', ['property', 'dataset', 'license', 'record_id']),
      optional('operating_status', str),
      ...struct('taxonomy', [optional('primary', str), ...strings('hierarchy')], 2),
      ...struct(
        'bbox',
        ['xmin', 'xmax', 'ymin', 'ymax'].map((n) => optional(n, { type: 'DOUBLE' })),
        4,
      ),
    ],
    rowGroupSize: groups.map((g) => g.length),
    codec: 'ZSTD',
    compressors: { ZSTD: (input) => new Uint8Array(zstdCompressSync(input)) },
  })
}

export const CATALOG = 'https://stac.overturemaps.org/catalog.json'
const DATA = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com'

/** The public catalog and bucket; swap `latest` or the parts between calls. */
export function overtureServer(parts: { bbox: number[]; file: ArrayBuffer }[]) {
  const state = {
    latest: '2026-12-16.0',
    parts,
    dataStatus: 206,
    /** Answers in place of the ranges asked for, in order. */
    failures: [] as Response[],
    hrefOf: (release: string, i: number) =>
      `${DATA}/release/${release}/theme=places/type=place/part-${i}.parquet`,
  }
  const fetch = fakeFetch((url, init) => {
    if (url === CATALOG) return json({ latest: state.latest })
    if (url.endsWith('/places/place/collection.json')) {
      return json({
        links: [
          { rel: 'root', href: '../../catalog.json' },
          ...state.parts.map((_, i) => ({ rel: 'item', href: `./${i}/${i}.json` })),
        ],
      })
    }
    const item = /\/([\d.-]+)\/places\/place\/(\d+)\/\d+\.json$/.exec(url)
    if (item) {
      const i = Number(item[2])
      return json({
        bbox: state.parts[i]!.bbox,
        assets: { aws: { href: state.hrefOf(item[1]!, i) } },
      })
    }
    const part = /part-(\d+)\.parquet$/.exec(url)
    if (!part) return new Response('', { status: 404 })
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '')
    if (!range) throw new Error('the whole file was asked for')
    const size = state.parts[Number(part[1])]!.file.byteLength
    if (range[2] !== '3' && state.failures.length) return state.failures.shift()!
    return new Response(
      state.parts[Number(part[1])]!.file.slice(Number(range[1]), Number(range[2]) + 1),
      {
        status: state.dataStatus,
        headers: { 'content-range': `bytes ${range[1]}-${range[2]}/${size}` },
      },
    )
  })
  return {
    state,
    fetch,
    partCalls: (i: number) => fetch.calls.filter((c) => c.url.endsWith(`part-${i}.parquet`)).length,
    dataCalls: () => fetch.calls.filter((c) => c.url.startsWith(DATA)).length,
  }
}

const UNITS: (WardUnit & { box: [number, number, number, number] })[] = [
  {
    code: '00001',
    provinceId: 'ha-noi',
    kind: 'ward',
    name: 'North',
    box: [20.9, 105.7, 21.1, 105.95],
  },
  {
    code: '00002',
    provinceId: 'da-nang',
    kind: 'ward',
    name: 'Middle',
    box: [16, 108.1, 16.1, 108.3],
  },
]

/** Two square wards, one in Ha Noi and one in Da Nang. */
export const testBoundaries: WardBoundaries = {
  size: UNITS.length,
  md5: 'b'.repeat(32),
  touches: (b) =>
    UNITS.some(
      ({ box: [s, w, n, e] }) => s <= b.north && n >= b.south && w <= b.east && e >= b.west,
    ),
  unitAt: (p) =>
    UNITS.find(({ box: [s, w, n, e] }) => p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e) ??
    null,
}
