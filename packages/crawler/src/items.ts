/*
 * What a dataset source saw last time, per area (ADR 0036). A dataset (an OSM extract) lists
 * everything it holds on each run, so a run can tell what disappeared since the last one:
 * those items become `not_seen` events, never deletions (venue truth keeps every observation;
 * an object can come back, or be redrawn under a new id). An item seen again after being
 * missed gets `seen_again`.
 *
 *   crawl_item_events  append-only log of transitions (first_seen, not_seen, seen_again)
 *   crawl_source_items projection: one row per (source, area, item) with its status
 *
 * Interface plus an in-memory version; the worker binds the Postgres one (@scm/core/crawler).
 */

export type ItemStatus = 'present' | 'not_seen'
export type ItemEvent = 'first_seen' | 'not_seen' | 'seen_again'

export type ReconcileInput = {
  sourceId: string
  areaId: string
  /** The dataset version (ISO 8601): an older one than the last reconciled is refused. */
  version: string
  runId: string
  now: Date
  /** Every item the dataset holds for this area now. */
  refs: readonly string[]
  /** False for dry runs: the diff is computed, nothing is written. */
  commit: boolean
}

export type ItemDiff = {
  firstSeen: string[]
  seenAgain: string[]
  notSeen: string[]
  /** Items present before and now. */
  unchanged: number
  /** The version is older than the last one reconciled for this source and area. */
  stale: boolean
}

export interface SourceItemLedger {
  reconcile(input: ReconcileInput): Promise<ItemDiff>
}

/** The diff itself (pure): previous statuses by ref against the refs seen now. */
export function diffItems(
  previous: ReadonlyMap<string, ItemStatus>,
  refs: readonly string[],
): Omit<ItemDiff, 'stale'> {
  const now = new Set(refs)
  const out = {
    firstSeen: [] as string[],
    seenAgain: [] as string[],
    notSeen: [] as string[],
    unchanged: 0,
  }
  for (const ref of now) {
    const was = previous.get(ref)
    if (was === undefined) out.firstSeen.push(ref)
    else if (was === 'not_seen') out.seenAgain.push(ref)
    else out.unchanged++
  }
  for (const [ref, status] of previous)
    if (status === 'present' && !now.has(ref)) out.notSeen.push(ref)
  out.firstSeen.sort()
  out.seenAgain.sort()
  out.notSeen.sort()
  return out
}

type MemItem = {
  status: ItemStatus
  version: string
  firstSeenAt: string
  lastSeenAt: string | null
  notSeenSince: string | null
  lastRunId: string
}

export function memoryItemLedger(): SourceItemLedger & {
  items: Map<string, MemItem>
  events: {
    sourceId: string
    areaId: string
    ref: string
    event: ItemEvent
    version: string
    runId: string
  }[]
} {
  const items = new Map<string, MemItem>()
  const events: {
    sourceId: string
    areaId: string
    ref: string
    event: ItemEvent
    version: string
    runId: string
  }[] = []
  const key = (s: string, a: string, r: string) => `${s}\u0000${a}\u0000${r}`
  return {
    items,
    events,
    async reconcile(input) {
      const prefix = `${input.sourceId}\u0000${input.areaId}\u0000`
      const previous = new Map<string, ItemStatus>()
      let lastVersion = ''
      for (const [k, v] of items) {
        if (!k.startsWith(prefix)) continue
        previous.set(k.slice(prefix.length), v.status)
        if (v.version > lastVersion) lastVersion = v.version
      }
      if (lastVersion && Date.parse(input.version) < Date.parse(lastVersion)) {
        return { firstSeen: [], seenAgain: [], notSeen: [], unchanged: 0, stale: true }
      }
      const diff = diffItems(previous, input.refs)
      if (!input.commit) return { ...diff, stale: false }
      const at = input.now.toISOString()
      const log = (ref: string, event: ItemEvent) =>
        events.push({
          sourceId: input.sourceId,
          areaId: input.areaId,
          ref,
          event,
          version: input.version,
          runId: input.runId,
        })
      for (const ref of new Set(input.refs)) {
        const k = key(input.sourceId, input.areaId, ref)
        const old = items.get(k)
        items.set(k, {
          status: 'present',
          version: input.version,
          firstSeenAt: old?.firstSeenAt ?? at,
          lastSeenAt: at,
          notSeenSince: null,
          lastRunId: input.runId,
        })
      }
      for (const ref of diff.notSeen) {
        const k = key(input.sourceId, input.areaId, ref)
        const old = items.get(k)!
        items.set(k, {
          ...old,
          status: 'not_seen',
          version: input.version,
          notSeenSince: at,
          lastRunId: input.runId,
        })
      }
      diff.firstSeen.forEach((r) => log(r, 'first_seen'))
      diff.seenAgain.forEach((r) => log(r, 'seen_again'))
      diff.notSeen.forEach((r) => log(r, 'not_seen'))
      return { ...diff, stale: false }
    },
  }
}
