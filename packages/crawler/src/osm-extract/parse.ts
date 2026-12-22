import { readOsmPbf, type OsmPbfBlock, type OsmPbfInfo } from '@osmix/pbf'
import {
  anchorKindOf,
  anchorName,
  anchorsNear,
  DEFAULT_ANCHOR_OPTIONS,
  type AnchorContext,
  type AnchorOptions,
  type NamedLine,
  type NamedPoint,
} from './anchors'
import { combine, ringGeometry, type Box, type Geometry, type Point } from './geometry'
import { classify, DEFAULT_NAME_PHRASES, type NamePhrases, type OsmTags } from './tags'

/*
 * Stream-parses an OSM PBF extract (@osmix/pbf, MIT) into the football objects it holds,
 * with a point, a box and an area each. Nothing but the matched objects is kept in memory:
 *
 *   pass 1  every block: tagged nodes that match (complete), ways and multipolygon relations
 *           that match (their node or member-way ids only).
 *   pass 2  nodes: coordinates of the matched ways' nodes; ways: node ids of the relations'
 *           member ways. Skipped when no way or relation matched.
 *   pass 3  nodes: coordinates of those member ways' nodes. Only when a relation matched.
 *
 * A pass stops reading once it is past the element types it needs (extracts are sorted by
 * type, then id: `Sort.Type_then_ID`). On the 335 MB Vietnam extract one pass takes about
 * 7 seconds and 250 MB of memory. Editor identities (user, uid, changeset) are never read.
 *
 * Anchors (ADR 0040, anchors.ts): pass 1 also keeps named roads, landmarks and localities;
 * pass 2 reads the coordinates of their nodes into typed arrays (a few million ids: a JS Set
 * would cost hundreds of MB); only those within reach of a football object are returned.
 */

export type ElementType = 'node' | 'way' | 'relation'

export type ExtractFeature = {
  /** `node/1`, `way/2`, `relation/3`: the candidate's sourceRef. */
  ref: string
  role: 'pitch' | 'centre' | 'court'
  /** A pitch is always football, a court never; a centre when its sport or name says so. */
  football: boolean
  tags: OsmTags
  geometry: Geometry
  /** Last edit of the object (ISO 8601), when the extract carries it. */
  timestamp: string | null
}

export type ExtractHeader = {
  /** The data's replication time (ISO 8601): the extract's version. */
  replicationTimestamp: string | null
  sequence: number | null
  bbox: Box | null
  writingProgram: string | null
}

export type ParseStats = {
  passes: number
  nodes: number
  ways: number
  relations: number
  /** Matched ways or relations whose nodes the extract does not hold (clipped at its edge). */
  missingGeometry: number
  /** Anchors kept (within reach of a football object): road pieces, landmarks, localities. */
  anchors?: { streets: number; landmarks: number; localities: number }
}

export type ParsedExtract = {
  header: ExtractHeader
  features: ExtractFeature[]
  stats: ParseStats
  /** Named things near the football objects, for generated labels (ADR 0040). */
  anchors: AnchorContext
}

/** Bytes of the extract, opened once per pass. */
export type ExtractOpener = () => AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>

type PendingWay = { id: number; tags: OsmTags; refs: number[]; timestamp: string | null }
type PendingRelation = { id: number; tags: OsmTags; wayIds: number[]; timestamp: string | null }

const NOT_NEEDED = Symbol('stop')

function strings(block: OsmPbfBlock) {
  const decoder = new TextDecoder()
  const cache: (string | undefined)[] = []
  return (i: number) => (cache[i] ??= decoder.decode(block.stringtable[i]))
}

function tagsOf(keys: number[], vals: number[], s: (i: number) => string): OsmTags {
  const tags: OsmTags = {}
  for (let i = 0; i < keys.length; i++) tags[s(keys[i]!)] = s(vals[i]!)
  return tags
}

const iso = (seconds: number | undefined, granularityMs: number) =>
  seconds ? new Date(seconds * granularityMs).toISOString() : null

const infoTime = (info: OsmPbfInfo | undefined, granularityMs: number) =>
  iso(info?.timestamp, granularityMs)

export type ExtractVisitor = {
  node?(
    id: number,
    lat: number,
    lng: number,
    tags: () => OsmTags,
    timestamp: () => string | null,
  ): void
  way?(id: number, refs: number[], tags: () => OsmTags, timestamp: () => string | null): void
  relation?(
    id: number,
    members: { type: number; id: number; role: string }[],
    tags: () => OsmTags,
    timestamp: () => string | null,
  ): void
}

/**
 * One pass over the file; returns how many elements of each type it read. With `sorted`, it
 * stops once past the last element type the visitor reads.
 */
export async function extractPass(open: ExtractOpener, visit: ExtractVisitor, sorted: boolean) {
  const { blocks } = await readOsmPbf(open())
  const seen = { nodes: 0, ways: 0, relations: 0 }
  const last = visit.relation ? 3 : visit.way ? 2 : 1
  try {
    for await (const block of blocks) {
      const s = strings(block)
      const gran = block.granularity ?? 100
      const latOff = block.lat_offset ?? 0
      const lonOff = block.lon_offset ?? 0
      const dateGran = block.date_granularity ?? 1000
      const coord = (v: number, off: number) => Math.round((off + gran * v) / 100) / 1e7
      for (const g of block.primitivegroup) {
        const typeRank = g.relations.length ? 3 : g.ways.length ? 2 : 1
        if (sorted && typeRank > last) throw NOT_NEEDED
        if (g.dense) {
          const d = g.dense
          seen.nodes += d.id.length
          if (visit.node) {
            let id = 0
            let lat = 0
            let lon = 0
            let ts = 0
            let kv = 0
            for (let i = 0; i < d.id.length; i++) {
              id += d.id[i]!
              lat += d.lat[i]!
              lon += d.lon[i]!
              ts += d.denseinfo?.timestamp[i] ?? 0
              const start = kv
              while (kv < d.keys_vals.length && d.keys_vals[kv] !== 0) kv += 2
              const end = kv
              kv++ // the 0 that ends this node's tags
              const time = ts
              visit.node(
                id,
                coord(lat, latOff),
                coord(lon, lonOff),
                () => {
                  const tags: OsmTags = {}
                  for (let j = start; j < end; j += 2)
                    tags[s(d.keys_vals[j]!)] = s(d.keys_vals[j + 1]!)
                  return tags
                },
                () => iso(time, dateGran),
              )
            }
          }
        }
        for (const n of g.nodes) {
          seen.nodes++
          visit.node?.(
            n.id,
            coord(n.lat, latOff),
            coord(n.lon, lonOff),
            () => tagsOf(n.keys, n.vals, s),
            () => infoTime(n.info, dateGran),
          )
        }
        for (const w of g.ways) {
          seen.ways++
          if (!visit.way) continue
          let ref = 0
          const refs = w.refs.map((d) => (ref += d))
          visit.way(
            w.id,
            refs,
            () => tagsOf(w.keys, w.vals, s),
            () => infoTime(w.info, dateGran),
          )
        }
        for (const r of g.relations) {
          seen.relations++
          if (!visit.relation) continue
          let mem = 0
          const members = r.memids.map((d, i) => ({
            type: r.types[i]!,
            id: (mem += d),
            role: s(r.roles_sid[i]!),
          }))
          visit.relation(
            r.id,
            members,
            () => tagsOf(r.keys, r.vals, s),
            () => infoTime(r.info, dateGran),
          )
        }
      }
    }
  } catch (e) {
    if (e !== NOT_NEEDED) throw e
    await blocks.return(undefined)
  }
  return seen
}

/** Cheap pre-check: only elements with one of these keys can match. */
const MAY_MATCH = (t: OsmTags) =>
  t.leisure === 'pitch' || t.leisure === 'sports_centre' ? t : null

/** Node ids (of anchor ways, of boundaries), then their coordinates: sorted typed arrays, not a Set. */
export class NodeTable {
  private ids = new Float64Array(1 << 16)
  private n = 0
  lat = new Float64Array(0)
  lng = new Float64Array(0)
  private last = -1
  private cursor = 0
  add(id: number) {
    if (this.n === this.ids.length) {
      const next = new Float64Array(this.ids.length * 2)
      next.set(this.ids)
      this.ids = next
    }
    this.ids[this.n++] = id
  }
  /** Sorts and de-duplicates the ids; coordinates start as NaN (not found). */
  seal() {
    const sorted = this.ids.subarray(0, this.n).sort()
    let m = 0
    for (let i = 0; i < sorted.length; i++)
      if (i === 0 || sorted[i] !== sorted[m - 1]) sorted[m++] = sorted[i]!
    this.ids = sorted.slice(0, m)
    this.n = m
    this.lat = new Float64Array(m).fill(Number.NaN)
    this.lng = new Float64Array(m).fill(Number.NaN)
  }
  get size() {
    return this.n
  }
  indexOf(id: number): number {
    // Nodes arrive in ascending id order in a sorted extract: walk a cursor, else bisect.
    if (id >= this.last) {
      while (this.cursor < this.n && this.ids[this.cursor]! < id) this.cursor++
      this.last = id
      return this.cursor < this.n && this.ids[this.cursor] === id ? this.cursor : -1
    }
    let lo = 0
    let hi = this.n - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const v = this.ids[mid]!
      if (v === id) return mid
      if (v < id) lo = mid + 1
      else hi = mid - 1
    }
    return -1
  }
  set(id: number, lat: number, lng: number) {
    const i = this.indexOf(id)
    if (i >= 0) {
      this.lat[i] = lat
      this.lng[i] = lng
    }
  }
  point(id: number): Point | null {
    let lo = 0
    let hi = this.n - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const v = this.ids[mid]!
      if (v === id) {
        const lat = this.lat[mid]!
        return Number.isNaN(lat) ? null : { lat, lng: this.lng[mid]! }
      }
      if (v < id) lo = mid + 1
      else hi = mid - 1
    }
    return null
  }
}

type AnchorWay = {
  id: number
  name: string
  kind: 'street' | 'landmark'
  start: number
  end: number
}

export async function parseExtract(
  open: ExtractOpener,
  opts: { phrases?: NamePhrases; anchors?: AnchorOptions | false } = {},
): Promise<ParsedExtract> {
  const phrases = opts.phrases ?? DEFAULT_NAME_PHRASES
  const anchorOpts = opts.anchors === false ? null : (opts.anchors ?? DEFAULT_ANCHOR_OPTIONS)
  const head = await readOsmPbf(open())
  await head.blocks.return(undefined)
  const h = head.header
  const header: ExtractHeader = {
    replicationTimestamp: h.osmosis_replication_timestamp
      ? new Date(h.osmosis_replication_timestamp * 1000).toISOString()
      : null,
    sequence: h.osmosis_replication_sequence_number ?? null,
    bbox: h.bbox
      ? { south: h.bbox.bottom, west: h.bbox.left, north: h.bbox.top, east: h.bbox.right }
      : null,
    writingProgram: h.writingprogram ?? null,
  }
  const sorted = h.optional_features.includes('Sort.Type_then_ID')

  const features: ExtractFeature[] = []
  const ways: PendingWay[] = []
  const relations: PendingRelation[] = []
  const stats: ParseStats = { passes: 1, nodes: 0, ways: 0, relations: 0, missingGeometry: 0 }
  const pointAnchors: (NamedPoint & { kind: 'landmark' | 'locality' })[] = []
  const anchorWays: AnchorWay[] = []
  const anchorRefs: number[] = []
  const anchorNodes = new NodeTable()

  const anchorOf = (t: OsmTags) => (anchorOpts && t.name ? anchorKindOf(t) : null)

  const seen = await extractPass(
    open,
    {
      node(id, lat, lng, tagsFn, ts) {
        const all = tagsFn()
        const tags = MAY_MATCH(all)
        const c = tags && classify(tags, phrases)
        if (!tags || !c) {
          const kind = anchorOf(all)
          if (kind === 'landmark' || kind === 'locality') {
            pointAnchors.push({ kind, ref: `node/${id}`, name: anchorName(all)!, lat, lng })
          }
          return
        }
        features.push({
          ref: `node/${id}`,
          role: c.role,
          football: c.role === 'pitch' || (c.role === 'centre' && c.football),
          tags,
          geometry: {
            lat,
            lng,
            bbox: { south: lat, west: lng, north: lat, east: lng },
            areaM2: null,
          },
          timestamp: ts(),
        })
      },
      way(id, refs, tagsFn, ts) {
        const all = tagsFn()
        const tags = MAY_MATCH(all)
        if (tags && classify(tags, phrases)) {
          ways.push({ id, tags, refs, timestamp: ts() })
          return
        }
        const kind = anchorOf(all)
        if (kind === 'street' || kind === 'landmark') {
          const start = anchorRefs.length
          for (const r of refs) {
            anchorRefs.push(r)
            anchorNodes.add(r)
          }
          anchorWays.push({ id, name: anchorName(all)!, kind, start, end: anchorRefs.length })
        }
      },
      relation(id, members, tagsFn, ts) {
        const tags = MAY_MATCH(tagsFn())
        if (!tags || tags.type !== 'multipolygon' || !classify(tags, phrases)) return
        const wayIds = members
          .filter((m) => m.type === 1 && (m.role === 'outer' || m.role === ''))
          .map((m) => m.id)
        if (wayIds.length) relations.push({ id, tags, wayIds, timestamp: ts() })
      },
    },
    false,
  )
  Object.assign(stats, seen)

  const coords = new Map<number, Point>()
  const memberRefs = new Map<number, number[]>()
  anchorNodes.seal()
  if (ways.length || relations.length || anchorNodes.size) {
    const wanted = new Set<number>(ways.flatMap((w) => w.refs))
    const memberIds = new Set<number>(relations.flatMap((r) => r.wayIds))
    stats.passes++
    await extractPass(
      open,
      {
        node(id, lat, lng) {
          if (wanted.has(id)) coords.set(id, { lat, lng })
          anchorNodes.set(id, lat, lng)
        },
        ...(memberIds.size
          ? {
              way(id: number, refs: number[]) {
                if (memberIds.has(id)) memberRefs.set(id, refs)
              },
            }
          : {}),
      },
      sorted,
    )
    const missing = new Set<number>()
    for (const refs of memberRefs.values()) for (const n of refs) if (!coords.has(n)) missing.add(n)
    if (missing.size) {
      stats.passes++
      await extractPass(
        open,
        {
          node(id, lat, lng) {
            if (missing.has(id)) coords.set(id, { lat, lng })
          },
        },
        sorted,
      )
    }
  }

  const geometryOf = (refs: number[]): Geometry | null => {
    const pts = refs.map((r) => coords.get(r)).filter((p): p is Point => p !== undefined)
    // A way clipped at the extract's edge keeps its geometry only when most nodes are there.
    return pts.length >= Math.max(1, Math.ceil(refs.length / 2)) ? ringGeometry(pts) : null
  }
  const push = (
    type: ElementType,
    id: number,
    tags: OsmTags,
    g: Geometry | null,
    ts: string | null,
  ) => {
    const c = classify(tags, phrases)
    if (!c) return
    if (!g) {
      stats.missingGeometry++
      return
    }
    features.push({
      ref: `${type}/${id}`,
      role: c.role,
      football: c.role === 'pitch' || (c.role === 'centre' && c.football),
      tags,
      geometry: g,
      timestamp: ts,
    })
  }
  for (const w of ways) push('way', w.id, w.tags, geometryOf(w.refs), w.timestamp)
  for (const r of relations) {
    const parts = r.wayIds
      .map((id) => memberRefs.get(id))
      .filter((refs): refs is number[] => refs !== undefined)
      .map(geometryOf)
      .filter((g): g is Geometry => g !== null)
    push('relation', r.id, r.tags, combine(parts), r.timestamp)
  }
  features.sort((a, b) => compareRefs(a.ref, b.ref))

  // Anchors within reach of a football object, for the labels of unnamed venues.
  const streets: NamedLine[] = []
  const landmarks: NamedPoint[] = []
  for (const w of anchorWays) {
    const points: Point[] = []
    for (let i = w.start; i < w.end; i++) {
      const p = anchorNodes.point(anchorRefs[i]!)
      if (p) points.push(p)
    }
    if (points.length === 0) continue
    if (w.kind === 'street') streets.push({ ref: `way/${w.id}`, name: w.name, points })
    else {
      // A named area (a school ground, a park): its outline's mean point.
      const lat = points.reduce((n, p) => n + p.lat, 0) / points.length
      const lng = points.reduce((n, p) => n + p.lng, 0) / points.length
      landmarks.push({ ref: `way/${w.id}`, name: w.name, lat, lng })
    }
  }
  for (const p of pointAnchors) {
    const { kind: _k, ...point } = p
    if (p.kind === 'landmark') landmarks.push(point)
  }
  const localities = pointAnchors
    .filter((p) => p.kind === 'locality')
    .map(({ kind: _k, ...point }) => point)
  const anchors = anchorOpts
    ? anchorsNear(
        { streets, landmarks, localities },
        // Courts are only read by name: they need no label.
        features.filter((f) => f.role !== 'court').map((f) => f.geometry.bbox),
        anchorOpts,
      )
    : { streets: [], landmarks: [], localities: [] }
  stats.anchors = {
    streets: anchors.streets.length,
    landmarks: anchors.landmarks.length,
    localities: anchors.localities.length,
  }
  return { header, features, stats, anchors }
}

const TYPE_ORDER: Record<string, number> = { node: 0, way: 1, relation: 2 }

/** node < way < relation, then by numeric id: a stable order for refs. */
export function compareRefs(a: string, b: string): number {
  const [ta = '', ia = '0'] = a.split('/')
  const [tb = '', ib = '0'] = b.split('/')
  return (TYPE_ORDER[ta] ?? 3) - (TYPE_ORDER[tb] ?? 3) || Number(ia) - Number(ib)
}
