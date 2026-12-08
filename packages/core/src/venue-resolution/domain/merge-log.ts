/*
 * The merge log (ADR 0037) is the truth about which venues are one; `venues.merged_into_id` is
 * its projection and can be rebuilt from it at any time. Pure.
 *
 * Every merge adds one edge "from -> into" (from was its own root at the time); every split
 * removes the edge of exactly one earlier merge. A venue's canonical venue is the root of its
 * chain of edges. Events are folded in log order (created_at, then id: UUIDv7 keys sort by
 * time).
 */

export type MergeLogEvent =
  | { id: string; kind: 'merge'; fromVenueId: string; intoVenueId: string }
  | { id: string; kind: 'split'; undoesEventId: string; fromVenueId: string; intoVenueId: string }

export type MergeFold = {
  /** Venue -> the venue it was merged into (one edge per absorbed venue). */
  edges: Map<string, { into: string; eventId: string }>
  /** Merge events not undone. */
  activeMerges: Set<string>
  /** Events that could not apply (a merge of a non-root, a cycle, a split of nothing). */
  rejected: string[]
}

export function rootOf(edges: MergeFold['edges'], venueId: string): string {
  let cur = venueId
  const seen = new Set<string>()
  for (let e = edges.get(cur); e; e = edges.get(cur)) {
    if (seen.has(cur)) throw new Error(`merge log: cycle at ${cur}`)
    seen.add(cur)
    cur = e.into
  }
  return cur
}

/** Can `from` be merged into `into` given the current edges? (Both resolved by the caller.) */
export function canMerge(edges: MergeFold['edges'], from: string, into: string): boolean {
  return from !== into && !edges.has(from) && rootOf(edges, into) !== from
}

export function foldMergeLog(events: readonly MergeLogEvent[]): MergeFold {
  const edges: MergeFold['edges'] = new Map()
  const activeMerges = new Set<string>()
  const rejected: string[] = []
  for (const ev of events) {
    if (ev.kind === 'merge') {
      if (!canMerge(edges, ev.fromVenueId, ev.intoVenueId)) {
        rejected.push(ev.id)
        continue
      }
      edges.set(ev.fromVenueId, { into: ev.intoVenueId, eventId: ev.id })
      activeMerges.add(ev.id)
    } else {
      const edge = edges.get(ev.fromVenueId)
      if (!activeMerges.has(ev.undoesEventId) || edge?.eventId !== ev.undoesEventId) {
        rejected.push(ev.id)
        continue
      }
      edges.delete(ev.fromVenueId)
      activeMerges.delete(ev.undoesEventId)
    }
  }
  return { edges, activeMerges, rejected }
}

/** The projection: every venue that has a canonical venue other than itself. */
export function mergedIntoMap(fold: MergeFold): Map<string, string> {
  const out = new Map<string, string>()
  for (const v of fold.edges.keys()) out.set(v, rootOf(fold.edges, v))
  return out
}
