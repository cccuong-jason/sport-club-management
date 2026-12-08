import { readOsmPbf, type OsmPbfBlock, type OsmPbfInfo } from '@osmix/pbf'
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
 */

export type ElementType = 'node' | 'way' | 'relation'

export type ExtractFeature = {
  /** `node/1`, `way/2`, `relation/3`: the candidate's sourceRef. */
  ref: string
  role: 'pitch' | 'centre'
  /** A pitch is always football; a centre when its sport or name says so. */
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
}

export type ParsedExtract = { header: ExtractHeader; features: ExtractFeature[]; stats: ParseStats }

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

type Visitor = {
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

/** One pass over the file; returns how many elements of each type it read. */
async function pass(open: ExtractOpener, visit: Visitor, sorted: boolean) {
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
const MAY_MATCH = (tags: () => OsmTags) => {
  const t = tags()
  return t.leisure === 'pitch' || t.leisure === 'sports_centre' ? t : null
}

export async function parseExtract(
  open: ExtractOpener,
  opts: { phrases?: NamePhrases } = {},
): Promise<ParsedExtract> {
  const phrases = opts.phrases ?? DEFAULT_NAME_PHRASES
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

  const seen = await pass(
    open,
    {
      node(id, lat, lng, tagsFn, ts) {
        const tags = MAY_MATCH(tagsFn)
        const c = tags && classify(tags, phrases)
        if (!tags || !c) return
        features.push({
          ref: `node/${id}`,
          role: c.role,
          football: c.role === 'pitch' || c.football,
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
        const tags = MAY_MATCH(tagsFn)
        if (tags && classify(tags, phrases)) ways.push({ id, tags, refs, timestamp: ts() })
      },
      relation(id, members, tagsFn, ts) {
        const tags = MAY_MATCH(tagsFn)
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
  if (ways.length || relations.length) {
    const wanted = new Set<number>(ways.flatMap((w) => w.refs))
    const memberIds = new Set<number>(relations.flatMap((r) => r.wayIds))
    stats.passes++
    await pass(
      open,
      {
        node(id, lat, lng) {
          if (wanted.has(id)) coords.set(id, { lat, lng })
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
      await pass(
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
      football: c.role === 'pitch' || c.football,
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
  return { header, features, stats }
}

const TYPE_ORDER: Record<string, number> = { node: 0, way: 1, relation: 2 }

/** node < way < relation, then by numeric id: a stable order for refs. */
export function compareRefs(a: string, b: string): number {
  const [ta = '', ia = '0'] = a.split('/')
  const [tb = '', ib = '0'] = b.split('/')
  return (TYPE_ORDER[ta] ?? 3) - (TYPE_ORDER[tb] ?? 3) || Number(ia) - Number(ib)
}
