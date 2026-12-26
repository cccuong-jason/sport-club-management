import {
  osmBlockToPbfBlobBytes,
  type OsmPbfBlock,
  type OsmPbfGroup,
  type OsmPbfHeaderBlock,
} from '@osmix/pbf'
import type { Area } from '../src/area'
import type { ExtractVenue } from '../src/osm-extract/cluster'
import type { Geometry, Point } from '../src/osm-extract/geometry'
import type { ExtractFeature, ExtractOpener } from '../src/osm-extract/parse'

/*
 * Small OSM PBF files built in the test (no binary fixtures): nodes (dense or plain), ways and
 * relations, each type in its own block, with a header that may declare the sort order.
 */

export type TestNode = {
  id: number
  lat: number
  lng: number
  tags?: Record<string, string>
  /** Seconds since the epoch. */
  timestamp?: number
}
export type TestWay = {
  id: number
  refs: number[]
  tags?: Record<string, string>
  timestamp?: number
}
export type TestRelation = {
  id: number
  members: { type: 'node' | 'way' | 'relation'; id: number; role: string }[]
  tags?: Record<string, string>
  timestamp?: number
}

export type PbfSpec = {
  nodes?: TestNode[]
  ways?: TestWay[]
  relations?: TestRelation[]
  /** Dense nodes (default) or plain nodes. */
  dense?: boolean
  sorted?: boolean
  replicationTimestamp?: number
  sequence?: number
  bbox?: { left: number; right: number; top: number; bottom: number }
  writingProgram?: string
  /** Put every type in one block (one group per type), instead of a block per type. */
  oneBlock?: boolean
}

function stringTable() {
  const list: string[] = ['']
  const index = new Map<string, number>([['', 0]])
  const enc = new TextEncoder()
  return {
    id(s: string) {
      let i = index.get(s)
      if (i === undefined) {
        i = list.length
        list.push(s)
        index.set(s, i)
      }
      return i
    },
    table: () => list.map((s) => enc.encode(s)),
  }
}

const deltas = (values: number[]) => values.map((v, i) => v - (i === 0 ? 0 : values[i - 1]!))
const raw = (deg: number) => Math.round(deg * 1e7)
const TYPE = { node: 0, way: 1, relation: 2 } as const

function kv(st: ReturnType<typeof stringTable>, tags: Record<string, string> = {}) {
  const keys: number[] = []
  const vals: number[] = []
  for (const [k, v] of Object.entries(tags)) {
    keys.push(st.id(k))
    vals.push(st.id(v))
  }
  return { keys, vals }
}

function nodeGroup(
  st: ReturnType<typeof stringTable>,
  nodes: TestNode[],
  dense: boolean,
): OsmPbfGroup {
  if (!dense) {
    return {
      nodes: nodes.map((n) => ({
        id: n.id,
        lat: raw(n.lat),
        lon: raw(n.lng),
        ...kv(st, n.tags),
        ...(n.timestamp ? { info: { timestamp: n.timestamp } } : {}),
      })),
      ways: [],
      relations: [],
    }
  }
  const keysVals: number[] = []
  for (const n of nodes) {
    for (const [k, v] of Object.entries(n.tags ?? {})) keysVals.push(st.id(k), st.id(v))
    keysVals.push(0)
  }
  const withTime = nodes.some((n) => n.timestamp)
  return {
    nodes: [],
    dense: {
      id: deltas(nodes.map((n) => n.id)),
      lat: deltas(nodes.map((n) => raw(n.lat))),
      lon: deltas(nodes.map((n) => raw(n.lng))),
      keys_vals: keysVals,
      ...(withTime
        ? {
            denseinfo: {
              version: nodes.map(() => 1),
              timestamp: deltas(nodes.map((n) => n.timestamp ?? 0)),
              changeset: nodes.map(() => 0),
              uid: nodes.map(() => 0),
              user_sid: nodes.map(() => 0),
              visible: nodes.map(() => true),
            },
          }
        : {}),
    },
    ways: [],
    relations: [],
  }
}

function wayGroup(st: ReturnType<typeof stringTable>, ways: TestWay[]): OsmPbfGroup {
  return {
    nodes: [],
    ways: ways.map((w) => ({
      id: w.id,
      refs: deltas(w.refs),
      ...kv(st, w.tags),
      ...(w.timestamp ? { info: { timestamp: w.timestamp } } : {}),
    })),
    relations: [],
  }
}

function relationGroup(st: ReturnType<typeof stringTable>, rels: TestRelation[]): OsmPbfGroup {
  return {
    nodes: [],
    ways: [],
    relations: rels.map((r) => ({
      id: r.id,
      memids: deltas(r.members.map((m) => m.id)),
      types: r.members.map((m) => TYPE[m.type]),
      roles_sid: r.members.map((m) => st.id(m.role)),
      ...kv(st, r.tags),
      ...(r.timestamp ? { info: { timestamp: r.timestamp } } : {}),
    })),
  }
}

/** The bytes of a PBF file. */
export async function buildPbf(spec: PbfSpec): Promise<Uint8Array> {
  const header: OsmPbfHeaderBlock = {
    required_features: ['OsmSchema-V0.6', 'DenseNodes'],
    optional_features: spec.sorted ? ['Sort.Type_then_ID'] : [],
    ...(spec.bbox ? { bbox: spec.bbox } : {}),
    ...(spec.writingProgram ? { writingprogram: spec.writingProgram } : {}),
    ...(spec.replicationTimestamp
      ? { osmosis_replication_timestamp: spec.replicationTimestamp }
      : {}),
    ...(spec.sequence !== undefined ? { osmosis_replication_sequence_number: spec.sequence } : {}),
  }
  const parts: Uint8Array[] = [await osmBlockToPbfBlobBytes(header)]
  const dense = spec.dense ?? true
  const groups = (st: ReturnType<typeof stringTable>) => ({
    nodes: spec.nodes?.length ? nodeGroup(st, spec.nodes, dense) : null,
    ways: spec.ways?.length ? wayGroup(st, spec.ways) : null,
    relations: spec.relations?.length ? relationGroup(st, spec.relations) : null,
  })
  const block = (st: ReturnType<typeof stringTable>, g: OsmPbfGroup[]): OsmPbfBlock => ({
    stringtable: st.table(),
    primitivegroup: g,
    // The library's unit is steps per degree; the file then says the usual 100 nanodegrees.
    granularity: 1e7,
    lat_offset: 0,
    lon_offset: 0,
    date_granularity: 1000,
  })
  if (spec.oneBlock) {
    const st = stringTable()
    const g = groups(st)
    const list = [g.nodes, g.ways, g.relations].filter((x): x is OsmPbfGroup => x !== null)
    parts.push(await osmBlockToPbfBlobBytes(block(st, list)))
  } else {
    for (const kind of ['nodes', 'ways', 'relations'] as const) {
      const st = stringTable()
      const g = groups(st)[kind]
      if (g) parts.push(await osmBlockToPbfBlobBytes(block(st, [g])))
    }
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** An opener over bytes, counting how many passes opened it. */
export function bytesOpener(bytes: Uint8Array): ExtractOpener & { opens: number } {
  const fn = Object.assign(
    () => {
      fn.opens++
      return (async function* () {
        // Two chunks, to cross a chunk boundary.
        const mid = Math.floor(bytes.length / 2)
        yield bytes.subarray(0, mid)
        yield bytes.subarray(mid)
      })()
    },
    { opens: 0 },
  )
  return fn
}

/** An opener yielding fixed-size chunks, counting the chunks each pass pulled. */
export function chunkedOpener(bytes: Uint8Array, size = 64): ExtractOpener & { pulled: number[] } {
  const fn = Object.assign(
    () => {
      const at = fn.pulled.push(0) - 1
      return (async function* () {
        for (let i = 0; i < bytes.length; i += size) {
          fn.pulled[at]!++
          yield bytes.subarray(i, i + size)
        }
      })()
    },
    { pulled: [] as number[] },
  )
  return fn
}

/** A ReadableStream opener (the type fetch bodies and file streams have). */
export const streamOpener =
  (bytes: Uint8Array): ExtractOpener =>
  () =>
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes)
        c.close()
      },
    })

/** A closed square ring of `sideM` metres with its south-west corner at (lat, lng), as node ids from `firstId`. */
export function squareNodes(firstId: number, lat: number, lng: number, sideM: number): TestNode[] {
  const dLat = sideM / 111_320
  const dLng = sideM / (111_320 * Math.cos((lat * Math.PI) / 180))
  return [
    { id: firstId, lat, lng },
    { id: firstId + 1, lat, lng: lng + dLng },
    { id: firstId + 2, lat: lat + dLat, lng: lng + dLng },
    { id: firstId + 3, lat: lat + dLat, lng },
  ]
}

/** A square's ring refs (closed). */
export const ring = (firstId: number) => [firstId, firstId + 1, firstId + 2, firstId + 3, firstId]

// ---------------------------------------------------------------------------------------
// Features and venues without a file

const M = 111_320

/** A geometry of a square `sideM` wide centred at (lat, lng); a point when sideM is 0. */
export function squareGeometry(lat: number, lng: number, sideM: number): Geometry {
  if (sideM === 0) {
    return { lat, lng, bbox: { south: lat, west: lng, north: lat, east: lng }, areaM2: null }
  }
  const h = sideM / 2 / M
  const w = sideM / 2 / (M * Math.cos((lat * Math.PI) / 180))
  return {
    lat,
    lng,
    bbox: { south: lat - h, west: lng - w, north: lat + h, east: lng + w },
    areaM2: Math.round(sideM * sideM),
  }
}

export function feature(
  ref: string,
  role: ExtractFeature['role'],
  at: Point & { sideM?: number },
  tags: Record<string, string> = {},
  over: Partial<ExtractFeature> = {},
): ExtractFeature {
  return {
    ref,
    role,
    football: role === 'pitch',
    tags: { leisure: role === 'centre' ? 'sports_centre' : 'pitch', ...tags },
    geometry: squareGeometry(at.lat, at.lng, at.sideM ?? 0),
    timestamp: null,
    ...over,
  }
}

/** Metres north / east of a point, in degrees. */
export const offset = (p: Point, northM: number, eastM: number): Point => ({
  lat: p.lat + northM / M,
  lng: p.lng + eastM / (M * Math.cos((p.lat * Math.PI) / 180)),
})

export function venue(ref: string, over: Partial<ExtractVenue> = {}): ExtractVenue {
  return {
    ref,
    name: 'Pitch One',
    centre: null,
    members: [ref],
    pitchTypes: ['5'],
    geometry: squareGeometry(10.72, 106.72, 30),
    tags: { leisure: 'pitch', sport: 'soccer', name: 'Pitch One' },
    timestamp: null,
    disused: false,
    ...over,
  }
}

/** A minimal area (schema defaults filled). */
export function testArea(id: string, bbox: Area['bbox'], over: Partial<Area> = {}): Area {
  return {
    id,
    name: id,
    nameEn: null,
    kind: 'province',
    province: null,
    legacyProvinces: [],
    localities: [],
    approximate: false,
    bbox,
    polygon: null,
    cellSizeKm: 2,
    recrawl: {},
    seeds: [],
    ...over,
  }
}
