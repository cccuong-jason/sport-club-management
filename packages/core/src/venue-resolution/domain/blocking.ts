import { distanceM } from '../../venue-truth/domain/geo'
import { DEFAULT_MATCHER_CONFIG, type MatcherConfig } from './config'
import type { PreparedEntity } from './entity'
import { geohashEncode, geohashNeighbourhood } from './geohash'

/*
 * Blocking: which pairs of venues are worth scoring at all, without comparing every venue
 * with every other one (O(n^2) for the whole country). A pair is a candidate when the two
 * share at least one block:
 *
 *   - a geohash cell or a neighbouring one (precision 6, about 1.2 x 0.6 km; coarse pins use
 *     precision 5, about 4.9 km, since their true spot can be kilometres away);
 *   - a phone number (a number on more than `maxPhoneBlock` venues is a call centre: skipped);
 *   - the same house number, street and province (ADR 0089), capped like phone numbers;
 *   - a distinctive normalized-name token (a token on more than `maxNameBlock` venues is too
 *     common: skipped). Name-token pairs with precise pins far apart are dropped before scoring.
 *
 * Each venue lands in a bounded number of blocks of bounded size, so the pair count grows
 * linearly with the number of venues.
 */

export type BlockingStats = {
  entities: number
  pairs: number
  /** Pairs found per block kind (a pair found by two kinds counts in both). */
  byKind: { cell: number; phone: number; name: number; street: number }
  oversizedPhoneBlocks: number
  oversizedNameBlocks: number
  /** Name-token pairs dropped because their precise pins are far apart. */
  farNamePairs: number
}

export type CandidatePair = { a: PreparedEntity; b: PreparedEntity }

/** Tokens too short or purely numeric say nothing about identity ("2", "a"). */
const distinctiveToken = (t: string) => t.length >= 3 && !/^\d+$/.test(t)

export function blockPairs(
  entities: readonly PreparedEntity[],
  cfg: MatcherConfig = DEFAULT_MATCHER_CONFIG,
): { pairs: CandidatePair[]; stats: BlockingStats } {
  const b = cfg.blocking
  const stats: BlockingStats = {
    entities: entities.length,
    pairs: 0,
    byKind: { cell: 0, phone: 0, name: 0, street: 0 },
    oversizedPhoneBlocks: 0,
    oversizedNameBlocks: 0,
    farNamePairs: 0,
  }
  const seen = new Set<string>()
  const pairs: CandidatePair[] = []
  const add = (x: PreparedEntity, y: PreparedEntity, kind: keyof BlockingStats['byKind']) => {
    if (x.id === y.id) return
    const [a, c] = x.id < y.id ? [x, y] : [y, x]
    const key = `${a.id}|${c.id}`
    stats.byKind[kind]++
    if (seen.has(key)) return
    seen.add(key)
    pairs.push({ a, b: c })
  }

  // Cells: each entity sits in one cell per precision; pairs come from its neighbourhood.
  const cells = new Map<string, PreparedEntity[]>()
  const cellOf = (e: PreparedEntity, precision: number) =>
    geohashEncode(e.location!.lat, e.location!.lng, precision)
  for (const e of entities) {
    if (!e.location) continue
    const precisions = e.location.precise ? [b.cellPrecision] : [b.coarseCellPrecision]
    // Coarse pins also sit in the fine grid so precise neighbours find them there.
    if (!e.location.precise) precisions.push(b.cellPrecision)
    for (const p of precisions) {
      const k = cellOf(e, p)
      const list = cells.get(k)
      if (list) list.push(e)
      else cells.set(k, [e])
    }
  }
  for (const e of entities) {
    if (!e.location) continue
    const p = e.location.precise ? b.cellPrecision : b.coarseCellPrecision
    for (const cell of geohashNeighbourhood(cellOf(e, p))) {
      for (const other of cells.get(cell) ?? []) add(e, other, 'cell')
    }
  }

  // Phones.
  const phones = new Map<string, PreparedEntity[]>()
  for (const e of entities) {
    for (const ph of e.phones) {
      const list = phones.get(ph)
      if (list) list.push(e)
      else phones.set(ph, [e])
    }
  }
  for (const list of phones.values()) {
    if (list.length < 2) continue
    if (list.length > b.maxPhoneBlock) {
      stats.oversizedPhoneBlocks++
      continue
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) add(list[i]!, list[j]!, 'phone')
    }
  }

  // Street addresses.
  const streets = new Map<string, PreparedEntity[]>()
  for (const e of entities) {
    for (const s of e.streets) streets.set(s, [...(streets.get(s) ?? []), e])
  }
  for (const list of streets.values()) {
    if (list.length > b.maxPhoneBlock) continue
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) add(list[i]!, list[j]!, 'street')
    }
  }

  // Distinctive name tokens.
  const tokens = new Map<string, PreparedEntity[]>()
  for (const e of entities) {
    for (const t of e.nameTokens) {
      if (!distinctiveToken(t)) continue
      const list = tokens.get(t)
      if (list) list.push(e)
      else tokens.set(t, [e])
    }
  }
  for (const list of tokens.values()) {
    if (list.length < 2) continue
    if (list.length > b.maxNameBlock) {
      stats.oversizedNameBlocks++
      continue
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const x = list[i]!
        const y = list[j]!
        if (
          x.location?.precise &&
          y.location?.precise &&
          distanceM(x.location, y.location) > b.nameBlockMaxDistanceM
        ) {
          stats.farNamePairs++
          continue
        }
        add(x, y, 'name')
      }
    }
  }

  stats.pairs = pairs.length
  return { pairs, stats }
}
