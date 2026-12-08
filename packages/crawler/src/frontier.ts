import { canonicalUrl, hostOf } from './registry'
import {
  adaptRecrawl,
  dueAfter,
  INITIAL_ADAPT_STATE,
  type AdaptState,
  type RecrawlBounds,
} from './schedule'

/*
 * The URL frontier: every page discovery finds (search results, sitemap entries, directory
 * listings, websites on Places) lands here once per canonical URL, with a priority, the
 * source that will fetch it, and the state that makes crawling polite and incremental:
 * retries with exponential backoff, the validators for conditional requests (ETag,
 * Last-Modified) and when the page is due again. A run claims due entries with a lease; an
 * entry whose lease ran out (a crashed worker) is due again.
 *
 * Interface plus an in-memory version here; the worker binds the Postgres one (crawl_frontier).
 */

export type FrontierStatus = 'queued' | 'claimed' | 'done' | 'failed'

export type FrontierEntry = {
  id: string
  url: string
  canonicalUrl: string
  host: string
  /** Source that fetches it (registry id). */
  sourceId: string
  /** Source that found it, and the area it was found for. */
  originSourceId: string
  areaId: string | null
  priority: number
  status: FrontierStatus
  attempts: number
  dueAt: string | null
  leaseRunId: string | null
  leaseUntil: string | null
  etag: string | null
  lastModified: string | null
  contentSha256: string | null
  lastErrorCode: string | null
  lastFetchedAt: string | null
} & Omit<AdaptState, 'priority'>

export type FrontierOffer = {
  url: string
  sourceId: string
  originSourceId: string
  areaId: string | null
  priority: number
}

export type ClaimOptions = {
  leaseMinutes: number
  /** Most entries for one host in one claim (politeness: other hosts go first). */
  perHost: number
}

export const FRONTIER_POLICY = {
  maxAttempts: 5,
  /** Backoff after a retryable failure: base * 2^(attempts-1), capped. */
  backoffBaseMinutes: 30,
  backoffMaxMinutes: 7 * 24 * 60,
  /** A permanent failure (404, robots) is looked at again after this long: sites change. */
  permanentRetryDays: 30,
  leaseMinutes: 60,
  perHost: 20,
} as const

export function backoffMinutes(attempts: number): number {
  const p = FRONTIER_POLICY
  return Math.min(p.backoffBaseMinutes * 2 ** Math.max(0, attempts - 1), p.backoffMaxMinutes)
}

export interface Frontier {
  /**
   * Adds URLs (once per canonical URL; a later offer can only raise the priority), then
   * claims for this run those that are due: new ones, retries whose backoff passed, pages
   * due for a recrawl, and abandoned leases. Returns the claimed entries.
   */
  offer(
    runId: string,
    offers: FrontierOffer[],
    now: Date,
    opts: ClaimOptions,
  ): Promise<FrontierEntry[]>
  /** Claims due entries an earlier run of this origin and area left behind. */
  claimDue(
    runId: string,
    filter: { originSourceId: string; areaId: string; limit: number },
    now: Date,
    opts: ClaimOptions,
  ): Promise<FrontierEntry[]>
  get(id: string): Promise<FrontierEntry | null>
  /**
   * Fetched (or 304): store validators, due again after the entry's adaptive interval (or
   * `recrawlDays` while it has none).
   */
  complete(
    id: string,
    runId: string,
    r: {
      notModified: boolean
      etag: string | null
      lastModified: string | null
      contentSha256: string | null
      recrawlDays: number
    },
    now: Date,
  ): Promise<void>
  /** Failed for this run: retryable ones back off, others wait `permanentRetryDays`. */
  fail(id: string, runId: string, code: string, retryable: boolean, now: Date): Promise<void>
  /**
   * The run's change outcome for a fetched page (ADR 0036): adapts the interval and priority
   * once per run and moves the due time. False when the entry is unknown, never fetched, or
   * held by another run.
   */
  adapt(
    id: string,
    runId: string,
    changed: boolean,
    bounds: RecrawlBounds,
    now: Date,
  ): Promise<boolean>
}

/** Due time after a completed fetch: the entry's own interval, else the source's days. */
export function completedDueAt(
  e: Pick<FrontierEntry, 'recrawlHours'>,
  recrawlDays: number,
  now: Date,
): string {
  return dueAfter(null, e.recrawlHours ?? recrawlDays * 24, now)
}

/** May `runId` adapt this entry now? Fetched, and not under another run's lease. */
export function adaptable(
  e: Pick<FrontierEntry, 'lastFetchedAt' | 'status' | 'leaseRunId'>,
  runId: string,
): boolean {
  return e.lastFetchedAt !== null && (e.status !== 'claimed' || e.leaseRunId === runId)
}

const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000).toISOString()

/** Shared by the in-memory and Postgres versions: is this entry claimable now? */
export function isDue(e: Pick<FrontierEntry, 'status' | 'dueAt' | 'leaseUntil'>, now: Date) {
  if (e.status === 'claimed')
    return e.leaseUntil !== null && Date.parse(e.leaseUntil) <= now.getTime()
  return e.dueAt !== null && Date.parse(e.dueAt) <= now.getTime()
}

/** Highest priority first, then oldest due; at most `perHost` per host. */
export function pickFair<
  T extends { host: string; priority: number; dueAt: string | null; id: string },
>(entries: T[], perHost: number, limit = Infinity): T[] {
  const sorted = [...entries].sort(
    (a, b) =>
      b.priority - a.priority ||
      (a.dueAt ?? '').localeCompare(b.dueAt ?? '') ||
      a.id.localeCompare(b.id),
  )
  const perHostCount = new Map<string, number>()
  const out: T[] = []
  for (const e of sorted) {
    const n = perHostCount.get(e.host) ?? 0
    if (n >= perHost) continue
    perHostCount.set(e.host, n + 1)
    out.push(e)
    if (out.length >= limit) break
  }
  return out
}

export function memoryFrontier(): Frontier & { entries: Map<string, FrontierEntry> } {
  const entries = new Map<string, FrontierEntry>()
  const byCanonical = new Map<string, string>()
  let seq = 0

  function claim(
    list: FrontierEntry[],
    runId: string,
    now: Date,
    opts: ClaimOptions,
    limit?: number,
  ) {
    const due = list.filter((e) => isDue(e, now))
    return pickFair(due, opts.perHost, limit).map((e) => {
      const claimed: FrontierEntry = {
        ...e,
        status: 'claimed',
        leaseRunId: runId,
        leaseUntil: addMinutes(now, opts.leaseMinutes),
      }
      entries.set(e.id, claimed)
      return claimed
    })
  }

  return {
    entries,
    async offer(runId, offers, now, opts) {
      const touched: FrontierEntry[] = []
      for (const o of offers) {
        const canonical = canonicalUrl(o.url)
        if (!canonical) continue
        const existing = byCanonical.get(canonical)
        if (existing) {
          const e = entries.get(existing)!
          if (o.priority > e.priority) entries.set(e.id, { ...e, priority: o.priority })
          touched.push(entries.get(existing)!)
          continue
        }
        const id = `f-${String(++seq).padStart(8, '0')}`
        const e: FrontierEntry = {
          id,
          url: o.url,
          canonicalUrl: canonical,
          host: hostOf(canonical),
          sourceId: o.sourceId,
          originSourceId: o.originSourceId,
          areaId: o.areaId,
          priority: o.priority,
          status: 'queued',
          attempts: 0,
          dueAt: now.toISOString(),
          leaseRunId: null,
          leaseUntil: null,
          etag: null,
          lastModified: null,
          contentSha256: null,
          lastErrorCode: null,
          lastFetchedAt: null,
          ...INITIAL_ADAPT_STATE,
        }
        entries.set(id, e)
        byCanonical.set(canonical, id)
        touched.push(e)
      }
      const unique = [...new Map(touched.map((e) => [e.id, entries.get(e.id)!])).values()]
      return claim(unique, runId, now, opts)
    },
    async claimDue(runId, f, now, opts) {
      const list = [...entries.values()].filter(
        (e) => e.originSourceId === f.originSourceId && e.areaId === f.areaId,
      )
      return claim(list, runId, now, opts, f.limit)
    },
    async get(id) {
      return entries.get(id) ?? null
    },
    async complete(id, runId, r, now) {
      const e = entries.get(id)
      if (!e || e.leaseRunId !== runId) return
      entries.set(id, {
        ...e,
        status: 'done',
        attempts: 0,
        dueAt: completedDueAt(e, r.recrawlDays, now),
        leaseRunId: null,
        leaseUntil: null,
        etag: r.notModified ? e.etag : r.etag,
        lastModified: r.notModified ? e.lastModified : r.lastModified,
        contentSha256: r.notModified ? e.contentSha256 : r.contentSha256,
        lastErrorCode: null,
        lastFetchedAt: now.toISOString(),
      })
    },
    async fail(id, runId, code, retryable, now) {
      const e = entries.get(id)
      if (!e || e.leaseRunId !== runId) return
      const attempts = e.attempts + 1
      const giveUp = !retryable || attempts >= FRONTIER_POLICY.maxAttempts
      entries.set(id, {
        ...e,
        status: giveUp ? 'failed' : 'queued',
        attempts,
        dueAt: addMinutes(
          now,
          giveUp ? FRONTIER_POLICY.permanentRetryDays * 24 * 60 : backoffMinutes(attempts),
        ),
        leaseRunId: null,
        leaseUntil: null,
        lastErrorCode: code,
      })
    },
    async adapt(id, runId, changed, bounds, now) {
      const e = entries.get(id)
      if (!e || !adaptable(e, runId)) return false
      const r = adaptRecrawl(e, { runId, changed, bounds, now })
      if (!r.write) return true
      const next = { ...e, ...r.state, priority: r.state.priority ?? e.priority }
      // Only a finished fetch has a recrawl time to move; a failure keeps its backoff.
      if (e.status === 'done') next.dueAt = dueAfter(e.lastFetchedAt, next.recrawlHours!, now)
      entries.set(id, next)
      return true
    },
  }
}
