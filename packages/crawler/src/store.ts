import { createHash } from 'node:crypto'
import type { SourceKind, VenueCandidate } from '@scm/contract'

/*
 * What the pipeline needs from the outside world, as interfaces. The worker
 * implements them on Postgres (@scm/core/crawler) and Storage; tests and the
 * dry run use the in-memory versions below.
 */

export type CrawlSourceKind = Extract<
  SourceKind,
  'google_places' | 'osm' | 'web_page' | 'facebook_page' | 'tiktok' | 'directory_site' | 'overture'
>

export type RunInfo = {
  id: string
  areaId: string
  source: CrawlSourceKind
  /** Registry id of the source (config/sources.json, crawl_sources). */
  sourceId: string
  dryRun: boolean
  status: 'running' | 'succeeded' | 'failed' | 'stopped'
  deadlineAt: string
  jobsPending: number
  /** Skip and error counts by code. */
  reasons: Record<string, number>
  /** Jobs that failed for good, and candidates handed to a sink. */
  errors: number
  emitted: number
}

export type RunDelta = Partial<{
  discovered: number
  pagesFetched: number
  snapshots: number
  extracted: number
  candidates: number
  emitted: number
  skipped: number
  errors: number
  jobsPending: number
}> & { outcomes?: Record<string, number>; reasons?: Record<string, number> }

export type SnapshotMeta = {
  key: string
  runId: string | null
  source: CrawlSourceKind
  sourceRef: string
  url: string | null
  /** osm-overpass | places-details | html | image */
  kind: string
  contentType: string
  byteSize: number
  sha256: string
  httpStatus: number | null
  fetchedAt: string
  publishedAt: string | null
  related: string[]
}

export interface CrawlStore {
  createRun(input: {
    areaId: string
    source: CrawlSourceKind
    /** Registry id; defaults to the kind (built-in sources, the social runner). */
    sourceId?: string
    trigger: 'cli' | 'schedule' | 'api'
    dryRun: boolean
    maxPages: number
    maxLlmTokens: number
    deadlineAt: Date
  }): Promise<RunInfo>
  getRun(runId: string): Promise<RunInfo | null>
  bump(runId: string, delta: RunDelta): Promise<void>
  /** Cost guard: one page from the run's budget; false when spent. */
  reservePage(runId: string): Promise<boolean>
  /** Cost guard: reserve an upper bound of LLM tokens; false when it would exceed the budget. */
  reserveTokens(runId: string, estimate: number): Promise<boolean>
  settleTokens(
    runId: string,
    s: { estimate: number; inputTokens: number; outputTokens: number },
  ): Promise<void>
  finishRun(
    runId: string,
    status: 'succeeded' | 'failed' | 'stopped',
    reason?: string | null,
  ): Promise<boolean>
  /**
   * Saves snapshot rows in one write (a page and its images). Called before the bytes go to
   * the blob store: a row referencing a sha256 keeps the blob from being collected.
   */
  saveSnapshots(list: SnapshotMeta[]): Promise<void>
  getSnapshot(key: string): Promise<SnapshotMeta | null>
  isJobDone(key: string): Promise<boolean>
  markJobDone(input: {
    key: string
    queue: string
    runId: string | null
    outcome: string | null
  }): Promise<boolean>
}

/**
 * Change detection on re-crawls (ADR 0036): compares what a document says about each source
 * reference (price, hours, phone, Zalo, status) with what the reference said last time,
 * records typed change events and returns how many there were. Idempotent per (reference,
 * run, document): a retried extract job records nothing twice. The worker binds it to
 * @scm/core's recordRefStates.
 */
export interface ChangeTracker {
  record(input: {
    runId: string
    sourceId: string
    areaId: string
    unitKey: string | null
    frontierId: string | null
    /** sha256 of the document's bytes. */
    snapshotSha256: string
    /** When the document was fetched (the observation time of what it says). */
    observedAt: string
    candidates: readonly VenueCandidate[]
  }): Promise<ChangeSummary>
}

export type ChangeSummary = {
  /** References compared (first sightings excluded). */
  compared: number
  /** References seen for the first time (the baseline for the next run). */
  firstSeen: number
  /** Change events recorded. */
  events: number
  /** Events by kind, e.g. {"price_changed": 1}. */
  byKind: Record<string, number>
}

/**
 * Raw bytes by content (ADR 0034): put() names the bytes by their sha256 and is idempotent,
 * get() takes that name. @scm/core's ContentStore (Postgres, S3-compatible, disk) satisfies it.
 */
export interface BlobStore {
  put(bytes: Uint8Array): Promise<{ sha256: string }>
  get(sha256: string): Promise<Uint8Array | null>
}

/** Per-host spacing shared by all workers: returns ms to wait before the request. */
export interface HostLimiter {
  reserve(host: string, intervalMs: number): Promise<number>
}

// ---------------------------------------------------------------------------
// In-memory implementations (tests, dry runs without a database)

type MemRun = Omit<RunInfo, 'errors' | 'emitted'> & {
  counters: Record<string, number>
  outcomes: Record<string, number>
  maxPages: number
  maxLlmTokens: number
  pagesFetched: number
  llmTokens: number
  llmReserved: number
  llmCalls: number
  stopReason: string | null
}

export function memoryCrawlStore() {
  const runs = new Map<string, MemRun>()
  const snapshots = new Map<string, SnapshotMeta>()
  const done = new Map<string, string | null>()
  let seq = 0
  const info = (r: MemRun): RunInfo => ({
    id: r.id,
    areaId: r.areaId,
    source: r.source,
    sourceId: r.sourceId,
    dryRun: r.dryRun,
    status: r.status,
    deadlineAt: r.deadlineAt,
    jobsPending: r.jobsPending,
    reasons: { ...r.reasons },
    errors: r.counters.errors ?? 0,
    emitted: r.counters.emitted ?? 0,
  })
  const store: CrawlStore & { runs: Map<string, MemRun> } = {
    runs,
    async createRun(input) {
      const id = `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`
      const r: MemRun = {
        id,
        areaId: input.areaId,
        source: input.source,
        sourceId: input.sourceId ?? input.source,
        dryRun: input.dryRun,
        status: 'running',
        deadlineAt: input.deadlineAt.toISOString(),
        jobsPending: 0,
        counters: {},
        outcomes: {},
        reasons: {},
        maxPages: input.maxPages,
        maxLlmTokens: input.maxLlmTokens,
        pagesFetched: 0,
        llmTokens: 0,
        llmReserved: 0,
        llmCalls: 0,
        stopReason: null,
      }
      runs.set(id, r)
      return info(r)
    },
    async getRun(id) {
      const r = runs.get(id)
      return r ? info(r) : null
    },
    async bump(id, delta) {
      const r = runs.get(id)
      if (!r) return
      const { outcomes = {}, reasons = {}, jobsPending, ...counters } = delta
      if (jobsPending) r.jobsPending = Math.max(0, r.jobsPending + jobsPending)
      for (const [k, v] of Object.entries(counters)) r.counters[k] = (r.counters[k] ?? 0) + v
      for (const [k, v] of Object.entries(outcomes)) r.outcomes[k] = (r.outcomes[k] ?? 0) + v
      for (const [k, v] of Object.entries(reasons)) r.reasons[k] = (r.reasons[k] ?? 0) + v
    },
    async reservePage(id) {
      const r = runs.get(id)
      if (!r || r.status !== 'running' || r.pagesFetched >= r.maxPages) return false
      r.pagesFetched++
      return true
    },
    async reserveTokens(id, estimate) {
      const r = runs.get(id)
      if (!r || r.status !== 'running') return false
      if (r.llmTokens + r.llmReserved + estimate > r.maxLlmTokens) return false
      r.llmReserved += estimate
      return true
    },
    async settleTokens(id, s) {
      const r = runs.get(id)
      if (!r) return
      r.llmReserved = Math.max(0, r.llmReserved - s.estimate)
      r.llmTokens += s.inputTokens + s.outputTokens
      r.llmCalls++
    },
    async finishRun(id, status, reason = null) {
      const r = runs.get(id)
      if (!r || r.status !== 'running') return false
      r.status = status
      r.stopReason = reason
      return true
    },
    async saveSnapshots(list) {
      // Like the database: the first fetch of these bytes is kept; the run is the latest.
      for (const meta of list) {
        const first = snapshots.get(meta.key)
        snapshots.set(meta.key, first ? { ...first, runId: meta.runId } : meta)
      }
    },
    async getSnapshot(key) {
      return snapshots.get(key) ?? null
    },
    async isJobDone(key) {
      return done.has(key)
    },
    async markJobDone({ key, outcome }) {
      if (done.has(key)) return false
      done.set(key, outcome)
      return true
    },
  }
  return store
}

export function memoryBlobStore(): BlobStore & { size(): number } {
  const blobs = new Map<string, Uint8Array>()
  return {
    async put(bytes) {
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      if (!blobs.has(sha256)) blobs.set(sha256, bytes.slice())
      return { sha256 }
    },
    async get(sha256) {
      return blobs.get(sha256) ?? null
    },
    size: () => blobs.size,
  }
}

/** Spaces requests per host inside one process. */
export function memoryHostLimiter(now: () => number = Date.now): HostLimiter {
  const next = new Map<string, number>()
  return {
    async reserve(host, intervalMs) {
      const t = now()
      const slot = Math.max(next.get(host) ?? t, t)
      next.set(host, slot + intervalMs)
      return slot - t
    },
  }
}
