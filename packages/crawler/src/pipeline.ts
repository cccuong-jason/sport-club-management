import { z } from 'zod'
import { venueCandidate, type VenueCandidate } from '@scm/contract'
import { findArea, gridUnits, localityUnits, type Area, type WorkUnit } from './area'
import { candidateKey, sha256Hex } from './candidates'
import { CELL_POLICY, type CellStore } from './cells'
import { CrawlError } from './errors'
import type { UsageCarrier } from './extract/anthropic'
import { pageToCandidates } from './extract/to-candidates'
import type { ExtractImage, Extractor } from './extract/types'
import { htmlToText, pageTitle } from './html'
import type { Http } from './http'
import { FRONTIER_POLICY, type Frontier, type FrontierOffer } from './frontier'
import { canonicalUrl, type UrlRouter } from './registry'
import type { IngestSink } from './sink'
import type {
  FetchRef,
  MapResult,
  RawDocument,
  SourceAdapter,
  StoredDocument,
} from './sources/types'
import { recrawlBounds, type RecrawlBounds } from './schedule'
import type {
  BlobStore,
  ChangeTracker,
  CrawlSourceKind,
  CrawlStore,
  RunInfo,
  SnapshotMeta,
} from './store'
import { areaGate } from './area-gate'
import { defaultVietnamScope, vietnamGate, type VietnamScope } from './vietnam'

/*
 * The crawl pipeline as queue jobs:
 *
 *   discover(run[, cell]) -> fetch(ref) -> extract(snapshot) -> emit(candidate)
 *                     \-> extract(snapshot)  (sources whose discovery returns full documents)
 *   finalize(run): ends the run once no job is pending (or the deadline passed)
 *   recrawl(area, source): starts a scheduled run
 *
 * Every job has an idempotency key. A job whose key is recorded as done has
 * already had its effect and is skipped; the queue also refuses a second
 * queued copy of the same key. Errors carry a code: retryable ones go back to
 * the queue (backoff), the rest end the job and are counted on the run.
 */

export const QUEUES = {
  discover: 'crawl-discover',
  fetch: 'crawl-fetch',
  extract: 'crawl-extract',
  emit: 'crawl-emit',
  finalize: 'crawl-finalize',
  recrawl: 'crawl-recrawl',
} as const
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

/** Retry policy per queue; the worker applies these when it creates the queues. */
export const QUEUE_OPTIONS: Record<
  QueueName,
  {
    retryLimit: number
    retryDelay: number
    retryBackoff: boolean
    /** Only with backoff. */
    retryDelayMax?: number
    expireInSeconds: number
  }
> = {
  'crawl-discover': {
    retryLimit: 4,
    retryDelay: 60,
    retryBackoff: true,
    retryDelayMax: 3600,
    expireInSeconds: 900,
  },
  'crawl-fetch': {
    retryLimit: 4,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 3600,
    expireInSeconds: 300,
  },
  'crawl-extract': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 1800,
    expireInSeconds: 600,
  },
  'crawl-emit': {
    retryLimit: 8,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 3600,
    expireInSeconds: 120,
  },
  'crawl-finalize': {
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: false,
    expireInSeconds: 60,
  },
  'crawl-recrawl': {
    retryLimit: 2,
    retryDelay: 300,
    retryBackoff: false,
    expireInSeconds: 60,
  },
}

/** A registry source id (the built-in sources use their kind as id). */
const sourceId = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)
const runId = z.string().min(1).max(64)

export const JOB_SCHEMAS = {
  'crawl-discover': z.object({
    runId,
    /** A unit key (grid cell, locality or 'area'); absent on the run's first discover job. */
    unit: z.string().min(1).max(128).optional(),
    /** First job only: claim units that are not due yet, and at most this many. */
    force: z.boolean().optional(),
    maxUnits: z.number().int().min(1).max(100_000).optional(),
  }),
  'crawl-fetch': z.object({
    runId,
    source: sourceId,
    ref: z.string().min(1).max(2048),
    url: z.string().max(2048).optional(),
    /** The frontier entry this fetch works (URL refs). */
    frontierId: z.string().min(1).max(64).optional(),
  }),
  'crawl-extract': z.object({
    runId,
    snapshotKey: z.string().min(1).max(512),
    /** When this run fetched it; the snapshot row keeps the first fetch of these bytes. */
    fetchedAt: z.iso.datetime({ offset: true }).optional(),
    /** Registry source that fetched it (its parser maps it); default the snapshot's kind. */
    sourceId: sourceId.optional(),
    /** The frontier entry (fetched pages) or the unit (discovery documents) it came from. */
    frontierId: z.string().min(1).max(64).optional(),
    unit: z.string().min(1).max(128).optional(),
    /** First read of that page or unit: the baseline, no adaptive outcome yet. */
    baseline: z.boolean().optional(),
    /** The bytes differ from the page's previous fetch (unknown on a first fetch). */
    contentChanged: z.boolean().optional(),
  }),
  'crawl-emit': z.object({ runId, candidate: venueCandidate }),
  'crawl-finalize': z.object({ runId }),
  'crawl-recrawl': z.object({ areaId: z.string().min(1).max(64), source: sourceId }),
} satisfies Record<QueueName, z.ZodType>
export type JobData<Q extends QueueName> = z.infer<(typeof JOB_SCHEMAS)[Q]>

export interface Enqueuer {
  /** Returns false when a job with this key is already queued or active. */
  send<Q extends QueueName>(
    queue: Q,
    data: JobData<Q>,
    opts: { key: string; startAfterSeconds?: number; priority?: number },
  ): Promise<boolean>
}

export type PipelineLimits = {
  maxPagesPerRun: number
  maxLlmTokensPerRun: number
  runDeadlineMinutes: number
  finalizeEverySeconds: number
  maxImagesForLlm: number
}

export type PipelineDeps = {
  store: CrawlStore
  blobs: BlobStore
  enqueuer: Enqueuer
  /** Adapters by registry id (built-in kinds included). */
  sources: Record<string, SourceAdapter>
  /** Per-unit discovery state (resumable, incremental). */
  cells: CellStore
  /** URL frontier (de-duplication, priority, backoff, conditional requests). */
  frontier: Frontier
  /** Which source fetches a discovered URL; default: the source the ref names. */
  route?: UrlRouter
  /** Days until a finished unit or fetched page is due again, per source id (default 30). */
  recrawlDays?: (sourceId: string) => number
  /** Adaptive recrawl bounds per source id (default from recrawlDays, ADR 0036). */
  recrawlBounds?: (sourceId: string) => RecrawlBounds
  /** Change detection on re-crawls (ADR 0036); without it only content hashes count. */
  changes?: ChangeTracker
  /** Minimum spacing per host (ms), to spread queued jobs instead of bunching them. */
  hostIntervalMs?: (host: string) => number
  /** A source's own rate limit (ms between its requests), to spread its unit jobs. */
  sourceIntervalMs?: (sourceId: string) => number
  /** The Vietnam scope gate; default from config. */
  scope?: VietnamScope
  /** The LLM extractor when configured, else the rules extractor. */
  extractor: Extractor
  sink: IngestSink
  /** Used instead of `sink` for dry runs. */
  dryRunSink: IngestSink
  areas: Area[]
  /** Search keywords per source. */
  keywords: Partial<Record<CrawlSourceKind, string[]>>
  /** Request function bound to a run's page budget. */
  httpFor: (runId: string) => Http
  limits: PipelineLimits
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
}

export type JobMeta = { retryCount: number; retryLimit: number }

/** Codes that mean "nothing to do" rather than "something broke". */
const SKIP_CODES = new Set([
  'not_modified',
  'source_disabled',
  'robots_disallowed',
  'budget_pages',
  'budget_tokens',
  'budget_requests',
  'budget_cost',
  'not_found',
  'unsupported_content_type',
  'too_large',
  'run_finished',
  'source_not_configured',
  'source_not_implemented',
  'extractor_not_configured',
])

/** Counters a paid API adds to the run's reasons: figures, not reasons. */
const METER_CODE = /_(?:requests|cost_micros)$/

const EXT: Record<string, string> = {
  'application/json': 'json',
  'text/html': 'html',
  'text/plain': 'txt',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** Outcome names from the ingest service become counter keys: keep them short snake_case. */
export function outcomeCode(outcome: string): string {
  const c = outcome
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40)
  return c || 'other'
}

const countBy = (codes: string[]) =>
  codes.reduce<Record<string, number>>((acc, c) => ((acc[c] = (acc[c] ?? 0) + 1), acc), {})

type Stored = { meta: SnapshotMeta; bytes: Uint8Array }

/** One snapshot row per document, related documents first (depth-first). */
function snapshotTree(runId: string, doc: RawDocument, out: Stored[]): SnapshotMeta {
  const related = (doc.related ?? []).map((r) => snapshotTree(runId, r, out).key)
  const ext = EXT[doc.contentType]
  if (!ext) throw new CrawlError('unsupported_content_type', false)
  const sha256 = sha256Hex(doc.bytes)
  // Addressed by source ref and content: the same bytes under another ref are another snapshot.
  const refBytes = new TextEncoder().encode(`${doc.sourceRef}\n`)
  const addressed = new Uint8Array(refBytes.byteLength + doc.bytes.byteLength)
  addressed.set(refBytes)
  addressed.set(doc.bytes, refBytes.byteLength)
  const meta: SnapshotMeta = {
    key: `crawl/${doc.source.replace(/_/g, '-')}/${sha256Hex(addressed)}.${ext}`,
    runId,
    source: doc.source,
    sourceRef: doc.sourceRef,
    url: doc.url,
    kind: doc.kind,
    contentType: doc.contentType,
    byteSize: doc.bytes.byteLength,
    sha256,
    httpStatus: doc.httpStatus,
    fetchedAt: doc.fetchedAt,
    publishedAt: doc.publishedAt,
    related,
  }
  out.push({ meta, bytes: doc.bytes })
  return meta
}

/**
 * Stores documents and their related documents and counts them on the run: all snapshot rows
 * in one write, then the bytes by content (ADR 0034). Rows first: a row naming a sha256 keeps
 * retention from collecting those bytes, so bytes written after it are never lost. A failure
 * after the rows fails the job, whose retry writes the same rows and bytes again (both
 * idempotent). Also used by the social runner.
 */
export async function storeRawDocuments(
  deps: { store: CrawlStore; blobs: BlobStore },
  runId: string,
  docs: readonly RawDocument[],
): Promise<SnapshotMeta[]> {
  const all: Stored[] = []
  const top = docs.map((d) => snapshotTree(runId, d, all))
  if (all.length === 0) return top
  await deps.store.saveSnapshots(all.map((s) => s.meta))
  const written = new Set<string>()
  for (const { meta, bytes } of all) {
    if (written.has(meta.sha256)) continue
    written.add(meta.sha256)
    const put = await deps.blobs.put(bytes)
    if (put.sha256 !== meta.sha256) throw new CrawlError('blob_store_mismatch', true)
  }
  await deps.store.bump(runId, { snapshots: all.length })
  return top
}

/** One document (and its related documents). */
export async function storeRawDocument(
  deps: { store: CrawlStore; blobs: BlobStore },
  runId: string,
  doc: RawDocument,
): Promise<SnapshotMeta> {
  const [meta] = await storeRawDocuments(deps, runId, [doc])
  return meta!
}

export function createPipeline(deps: PipelineDeps) {
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? (() => {})
  const { store, cells, frontier } = deps
  const scope = deps.scope ?? defaultVietnamScope()
  const recrawlDays = deps.recrawlDays ?? (() => 30)
  const boundsOf = deps.recrawlBounds ?? ((id: string) => recrawlBounds(recrawlDays(id)))
  const hostInterval = deps.hostIntervalMs ?? (() => 2_000)
  const sourceInterval = deps.sourceIntervalMs ?? (() => 2_000)
  const claimOpts = { leaseMinutes: FRONTIER_POLICY.leaseMinutes, perHost: FRONTIER_POLICY.perHost }

  /** Enqueues a job, counting it as pending on its run until it reaches a terminal state. */
  async function enqueue<Q extends QueueName>(
    queue: Q,
    data: JobData<Q>,
    key: string,
    opts: { startAfterSeconds?: number; countPending?: boolean; priority?: number } = {},
  ): Promise<boolean> {
    const count = opts.countPending !== false && 'runId' in data
    if (await store.isJobDone(key)) return false
    const id = (data as { runId?: string }).runId
    if (count && id) await store.bump(id, { jobsPending: 1 })
    const sent = await deps.enqueuer.send(queue, data, {
      key,
      startAfterSeconds: opts.startAfterSeconds,
      priority: opts.priority,
    })
    if (!sent && count && id) await store.bump(id, { jobsPending: -1 })
    return sent
  }

  function keyOf<Q extends QueueName>(queue: Q, data: JobData<Q>): string {
    const d = data as Record<string, unknown>
    switch (queue) {
      case QUEUES.discover:
        return `discover:${d.runId}:${d.unit ?? '*'}`
      case QUEUES.fetch:
        return `fetch:${d.runId}:${d.source}:${sha256Hex(String(d.ref)).slice(0, 24)}`
      case QUEUES.extract:
        return `extract:${d.runId}:${d.snapshotKey}`
      case QUEUES.emit:
        return `emit:${candidateKey(d.candidate as VenueCandidate)}`
      default:
        return `${queue}:${JSON.stringify(data)}`
    }
  }

  function adapterOf(id: string): SourceAdapter {
    const a = deps.sources[id]
    if (!a) throw new CrawlError('unknown_source', false)
    return a
  }

  async function storeDocuments(run: RunInfo, docs: RawDocument[]): Promise<SnapshotMeta[]> {
    return storeRawDocuments(deps, run.id, docs)
  }

  /**
   * Hands refs to the fetch queue. URL refs go through the frontier first: routed to the
   * source that reads them (or skipped: blocked host...), de-duplicated by canonical URL, and
   * only the ones due now are claimed and queued, spread over each host's rate. Other refs
   * (Places ids) are queued directly. `seen` holds the canonical URLs this job already offered: a page listed twice (two listing pages, two queries) is
   * offered once, and only pages the frontier holds back count as `pages_not_due` (fetched
   * recently, backing off after a failure, or taken by another job).
   */
  async function enqueueFetches(run: RunInfo, refs: FetchRef[], seen = new Set<string>()) {
    let n = 0
    const offers: FrontierOffer[] = []
    const skipped: string[] = []
    for (const ref of refs) {
      const url = ref.url ?? (/^https?:\/\//.test(ref.ref) ? ref.ref : null)
      if (!url) {
        if (!deps.sources[ref.source]?.availability().enabled) continue
        const data = { runId: run.id, source: ref.source, ref: ref.ref }
        if (await enqueue(QUEUES.fetch, data, keyOf(QUEUES.fetch, data))) n++
        continue
      }
      const route = deps.route ? deps.route(url) : { sourceId: ref.source }
      if ('skip' in route) {
        skipped.push(route.skip)
        continue
      }
      if (!deps.sources[route.sourceId]?.availability().enabled) {
        skipped.push('source_disabled')
        continue
      }
      const canonical = canonicalUrl(url)
      if (canonical) {
        if (seen.has(canonical)) continue
        seen.add(canonical)
      }
      offers.push({
        url,
        sourceId: route.sourceId,
        originSourceId: run.sourceId,
        areaId: run.areaId,
        priority: ref.priority ?? 50,
      })
    }
    if (skipped.length)
      await store.bump(run.id, { skipped: skipped.length, reasons: countBy(skipped) })
    if (offers.length) {
      const claimed = await frontier.offer(run.id, offers, now(), claimOpts)
      const offered = offers.filter((o) => canonicalUrl(o.url) !== null).length
      const waiting = offered - claimed.length
      if (waiting > 0) await store.bump(run.id, { reasons: { pages_not_due: waiting } })
      n += await queueEntries(run, claimed)
    }
    return n
  }

  async function queueEntries(run: RunInfo, entries: Awaited<ReturnType<Frontier['offer']>>) {
    let n = 0
    const perHost = new Map<string, number>()
    for (const e of entries) {
      const k = perHost.get(e.host) ?? 0
      perHost.set(e.host, k + 1)
      const data = { runId: run.id, source: e.sourceId, ref: e.url, url: e.url, frontierId: e.id }
      const sent = await enqueue(QUEUES.fetch, data, keyOf(QUEUES.fetch, data), {
        startAfterSeconds: Math.floor((k * hostInterval(e.host)) / 1000) || undefined,
        priority: e.priority,
      })
      if (sent) n++
    }
    return n
  }

  type ExtractOrigin = Pick<
    JobData<'crawl-extract'>,
    'frontierId' | 'unit' | 'baseline' | 'contentChanged'
  >

  async function enqueueExtract(
    run: RunInfo,
    meta: SnapshotMeta,
    sourceId?: string,
    origin: ExtractOrigin = {},
  ) {
    const data = {
      runId: run.id,
      snapshotKey: meta.key,
      fetchedAt: meta.fetchedAt,
      sourceId,
      ...origin,
    }
    await enqueue(QUEUES.extract, data, keyOf(QUEUES.extract, data))
  }

  /**
   * Pages whose text came with a search result. The frontier decides like for any other page:
   * one per canonical URL, only when due; the entry then counts as fetched, so the next visit
   * is a live one. A page on a directory's host goes back as a ref for that directory's parser.
   */
  async function takePages(run: RunInfo, pages: RawDocument[], seen: Set<string>) {
    const live: FetchRef[] = []
    const skipped: string[] = []
    const byUrl = new Map<string, RawDocument>()
    const offers: FrontierOffer[] = []
    for (const doc of pages) {
      const url = doc.url!
      const canonical = canonicalUrl(url)
      if (!canonical || seen.has(canonical)) continue
      const route = deps.route ? deps.route(url) : { sourceId: doc.source }
      if ('skip' in route) {
        skipped.push(route.skip)
        continue
      }
      const reader = deps.sources[route.sourceId]
      if (reader?.kind !== doc.source) {
        live.push({ source: route.sourceId, ref: url, url })
        continue
      }
      if (!reader.availability().enabled) {
        skipped.push('source_disabled')
        continue
      }
      seen.add(canonical)
      byUrl.set(canonical, doc)
      offers.push({
        url,
        sourceId: route.sourceId,
        originSourceId: run.sourceId,
        areaId: run.areaId,
        priority: 50,
      })
    }
    if (skipped.length)
      await store.bump(run.id, { skipped: skipped.length, reasons: countBy(skipped) })
    if (offers.length === 0) return live
    const claimed = await frontier.offer(run.id, offers, now(), {
      ...claimOpts,
      perHost: offers.length,
    })
    const waiting = offers.length - claimed.length
    if (waiting > 0) await store.bump(run.id, { reasons: { pages_not_due: waiting } })
    const due = claimed.flatMap((entry) => {
      const doc = byUrl.get(entry.canonicalUrl)
      return doc ? [{ entry, doc }] : []
    })
    const metas = await storeDocuments(
      run,
      due.map((d) => d.doc),
    )
    for (const [i, { entry }] of due.entries()) {
      await enqueueExtract(run, metas[i]!, entry.sourceId, {
        frontierId: entry.id,
        baseline: entry.lastFetchedAt === null,
      })
      await frontier.complete(
        entry.id,
        run.id,
        {
          notModified: false,
          etag: null,
          lastModified: null,
          // The search engine's text, not the page's bytes: the next fetch has nothing to compare.
          contentSha256: null,
          recrawlDays: recrawlDays(entry.sourceId),
        },
        now(),
      )
    }
    return live
  }

  function unitsOf(adapter: SourceAdapter, area: Area): WorkUnit[] {
    if (adapter.granularity === 'cell') {
      return gridUnits(area, {
        cellSizeKm: adapter.cellSizeKm ?? undefined,
        keep: (b) => scope.touches(b),
      })
    }
    if (adapter.granularity === 'locality') return localityUnits(area)
    return []
  }

  // ---- handlers ------------------------------------------------------------

  /** The run's first job: claims the units that are due and queues one discover job each. */
  async function fanOut(
    run: RunInfo,
    adapter: SourceAdapter,
    area: Area,
    data: JobData<'crawl-discover'>,
  ) {
    const units = unitsOf(adapter, area)
    if (adapter.granularity !== 'area' && units.length === 0) {
      // Every grid cell is outside Vietnam (or the area lists no locality): nothing to crawl.
      await store.bump(run.id, { skipped: 1, reasons: { outside_vietnam: 1 } })
      return 'nothing_due'
    }
    const keys = units.length ? units.map((u) => u.key) : ['area']
    const { claimed, notDue, deferred } = await cells.claim(
      run.id,
      area.id,
      run.sourceId,
      keys,
      now(),
      {
        leaseMinutes: CELL_POLICY.leaseMinutes,
        force: data.force ?? false,
        limit: data.maxUnits,
      },
    )
    // Pages earlier runs of this source and area found but did not fetch.
    const left = await frontier.claimDue(
      run.id,
      { originSourceId: run.sourceId, areaId: area.id, limit: deps.limits.maxPagesPerRun },
      now(),
      claimOpts,
    )
    await queueEntries(run, left)
    const reasons: Record<string, number> = {}
    if (notDue) reasons.units_not_due = notDue
    if (deferred) reasons.units_deferred = deferred // over maxUnits: due for the next run
    if (notDue || deferred) await store.bump(run.id, { reasons })
    // Unit jobs are spread over the source's rate so they do not queue behind each other.
    const spacing = ((adapter.requestsPerUnit ?? 1) * sourceInterval(run.sourceId)) / 1000
    let i = 0
    for (const unit of claimed) {
      const d = { runId: run.id, unit }
      await enqueue(QUEUES.discover, d, keyOf(QUEUES.discover, d), {
        startAfterSeconds: Math.floor(i++ * spacing) || undefined,
      })
    }
    return claimed.length ? 'fanned_out' : 'nothing_due'
  }

  async function discover(run: RunInfo, data: JobData<'crawl-discover'>): Promise<string> {
    const adapter = adapterOf(run.sourceId)
    const availability = adapter.availability()
    if (!availability.enabled) throw new CrawlError(availability.code, false)
    const area = findArea(deps.areas, run.areaId)
    if (!area) throw new CrawlError('unknown_area', false)
    if (data.unit === undefined) return fanOut(run, adapter, area, data)

    const unit =
      data.unit === 'area'
        ? null
        : (unitsOf(adapter, area).find((u) => u.key === data.unit) ?? null)
    if (data.unit !== 'area' && !unit) throw new CrawlError('unknown_cell', false)
    const state = await cells.get(area.id, run.sourceId, data.unit)
    const handed = new Set<string>()
    const offered = new Set<string>()
    const refKey = (r: FetchRef) => `${r.source}\u0000${r.url ?? r.ref}`
    const result = await adapter.discover({
      http: deps.httpFor(run.id),
      area,
      province: area.province ? findArea(deps.areas, area.province) : null,
      cell: unit?.kind === 'grid' ? unit.cell : null,
      unit,
      keywords: deps.keywords[adapter.kind] ?? [],
      now,
      runId: run.id,
      dryRun: run.dryRun,
      cursor: state?.cursor ?? null,
      checkpoint: async (cursor, found, pages = []) => {
        const live = await takePages(run, pages, offered)
        await enqueueFetches(run, [...found, ...live], offered)
        for (const r of found) handed.add(refKey(r))
        await cells.checkpoint(
          area.id,
          run.sourceId,
          data.unit!,
          run.id,
          cursor,
          found.length + pages.length,
        )
        if (pages.length) await store.bump(run.id, { discovered: pages.length })
      },
    })
    // A unit never finished before is read for the first time: its documents are the baseline.
    const origin = { unit: data.unit, baseline: !state?.finishedAt }
    for (const meta of await storeDocuments(run, result.documents)) {
      await enqueueExtract(run, meta, adapter.id ?? adapter.kind, origin)
    }
    // Refs handed over at checkpoints are already in the frontier (or skipped with a reason).
    await enqueueFetches(
      run,
      result.refs.filter((r) => !handed.has(refKey(r))),
      offered,
    )
    const skipped = result.skipped ?? []
    const reasons = countBy(skipped)
    for (const [k, v] of Object.entries(result.stats ?? {})) reasons[k] = (reasons[k] ?? 0) + v
    await store.bump(run.id, {
      discovered: result.refs.length + result.documents.length,
      skipped: skipped.length,
      reasons,
    })
    await cells.finish(area.id, run.sourceId, data.unit, run.id, now(), recrawlDays(run.sourceId))
    return 'discovered'
  }

  async function fetchRef(run: RunInfo, data: JobData<'crawl-fetch'>): Promise<string> {
    const adapter = adapterOf(data.source)
    const availability = adapter.availability()
    if (!availability.enabled) throw new CrawlError(availability.code, false)
    const entry = data.frontierId ? await frontier.get(data.frontierId) : null
    const conditional = entry ? { etag: entry.etag, lastModified: entry.lastModified } : undefined
    let doc: RawDocument
    try {
      doc = await adapter.fetch(
        { source: data.source, ref: data.ref, url: data.url },
        { http: deps.httpFor(run.id), now, conditional },
      )
    } catch (e) {
      if (entry && e instanceof CrawlError && e.code === 'not_modified') {
        await frontier.complete(
          entry.id,
          run.id,
          {
            notModified: true,
            etag: null,
            lastModified: null,
            contentSha256: null,
            recrawlDays: recrawlDays(data.source),
          },
          now(),
        )
        // Not modified since the last fetch: nothing changed, the page backs off.
        if (entry.lastFetchedAt) {
          await frontier.adapt(entry.id, run.id, false, boundsOf(data.source), now())
        }
      }
      throw e
    }
    const [stored] = await storeDocuments(run, [doc])
    const meta = stored!
    if (entry) {
      await frontier.complete(
        entry.id,
        run.id,
        {
          notModified: false,
          etag: doc.validators?.etag ?? null,
          lastModified: doc.validators?.lastModified ?? null,
          contentSha256: meta.sha256,
          recrawlDays: recrawlDays(data.source),
        },
        now(),
      )
    }
    await enqueueExtract(
      run,
      meta,
      adapter.id ?? adapter.kind,
      entry
        ? {
            frontierId: entry.id,
            baseline: entry.lastFetchedAt === null,
            contentChanged:
              entry.contentSha256 === null ? undefined : entry.contentSha256 !== meta.sha256,
          }
        : {},
    )
    return 'fetched'
  }

  async function loadDocument(key: string, fetchedAt?: string): Promise<StoredDocument> {
    const stored = await store.getSnapshot(key)
    const bytes = stored ? await deps.blobs.get(stored.sha256) : null
    if (!stored || !bytes) throw new CrawlError('snapshot_missing', false)
    const meta = fetchedAt ? { ...stored, fetchedAt } : stored
    const related: StoredDocument['related'] = []
    for (const k of meta.related) {
      const m = await store.getSnapshot(k)
      const b = m ? await deps.blobs.get(m.sha256) : null
      if (m && b) related.push({ meta: m, bytes: b })
    }
    return { meta, bytes, related }
  }

  async function runExtractor(run: RunInfo, doc: StoredDocument): Promise<MapResult> {
    const raw = new TextDecoder().decode(doc.bytes)
    const isHtml = doc.meta.contentType === 'text/html'
    const text = isHtml ? htmlToText(raw) : raw
    const images: ExtractImage[] = doc.related
      .filter((r) => r.meta.kind === 'image')
      .slice(0, deps.limits.maxImagesForLlm)
      .map((r) => ({
        key: r.meta.key,
        mediaType: r.meta.contentType,
        base64: Buffer.from(r.bytes).toString('base64'),
      }))
    const input = {
      url: doc.meta.url,
      text,
      title: isHtml
        ? pageTitle(raw)
        : doc.meta.kind === 'exa-result'
          ? raw.slice(0, raw.indexOf('\n')) || null
          : null,
      images,
      html: isHtml ? raw : undefined,
    }
    const { extractor } = deps
    const estimate = extractor.estimateTokens(input)
    if (estimate > 0 && !(await store.reserveTokens(run.id, estimate))) {
      throw new CrawlError('budget_tokens', false)
    }
    let usage = { inputTokens: 0, outputTokens: 0 }
    try {
      const result = await extractor.extract(input)
      usage = result.usage
      const mapped = pageToCandidates(doc, result.page, extractor.id, text)
      if (result.truncated) mapped.skipped.push('input_truncated')
      return mapped
    } catch (e) {
      usage = (e as UsageCarrier).usage ?? usage
      throw e
    } finally {
      if (estimate > 0) await store.settleTokens(run.id, { estimate, ...usage })
    }
  }

  async function extract(run: RunInfo, data: JobData<'crawl-extract'>): Promise<string> {
    const doc = await loadDocument(data.snapshotKey, data.fetchedAt)
    const adapter = deps.sources[data.sourceId ?? doc.meta.source] ?? adapterOf(doc.meta.source)
    const mapped = adapter.map(doc) ?? (await runExtractor(run, doc))
    const followUps = [...mapped.followUps, ...(adapter.followUpsAfterExtract?.(doc, mapped) ?? [])]
    const skipped = [...mapped.skipped]
    const kept: VenueCandidate[] = []
    // Which registry source the page's facts come from (ADR 0048): core keeps sources on
    // probation out of corroboration and publication by this id. A page fetched from the
    // frontier comes from the source that found it (an archived page's live refetch is still
    // the archive's find); a directory listing is that directory's, however it was fetched.
    const entry = data.frontierId ? await frontier.get(data.frontierId) : null
    const lineage = entry?.originSourceId ?? data.sourceId ?? run.sourceId
    const originOf = (c: VenueCandidate) => {
      if (c.source === 'directory_site' && deps.route) {
        const r = deps.route(c.sourceRef)
        if ('sourceId' in r) return r.sourceId
      }
      return lineage
    }
    const area = findArea(deps.areas, run.areaId)
    const province = area?.province ? (findArea(deps.areas, area.province) ?? null) : null
    for (const found of mapped.candidates) {
      const candidate = withOrigin(found, originOf(found))
      let gate = vietnamGate(candidate, scope)
      if (gate.ok && area) gate = areaGate(candidate, area, { province })
      if (!gate.ok) {
        skipped.push(gate.reason)
        continue
      }
      kept.push(candidate)
      const d = { runId: run.id, candidate }
      await enqueue(QUEUES.emit, d, keyOf(QUEUES.emit, d))
    }
    await enqueueFetches(run, followUps)
    const changes = await trackChanges(run, data, doc, kept)
    await store.bump(run.id, {
      extracted: 1,
      candidates: kept.length,
      skipped: skipped.length,
      reasons: countBy(skipped),
      ...(changes.events ? { outcomes: changes.byKind } : {}),
    })
    return 'extracted'
  }

  /**
   * Change detection and the adaptive schedule (ADR 0036). The document's candidates are
   * compared with what their references said last time; the page (frontier entry) or unit it
   * came from is then adapted: changed when an event was recorded, or, for a document without
   * venues (a listing, a search page), when its bytes differ from the previous fetch. A first
   * read is the baseline and adapts nothing.
   */
  async function trackChanges(
    run: RunInfo,
    data: JobData<'crawl-extract'>,
    doc: StoredDocument,
    kept: VenueCandidate[],
  ) {
    const none = { compared: 0, firstSeen: 0, events: 0, byKind: {} as Record<string, number> }
    const summary =
      deps.changes && kept.length > 0
        ? await deps.changes.record({
            runId: run.id,
            sourceId: data.sourceId ?? run.sourceId,
            areaId: run.areaId,
            unitKey: data.unit ?? null,
            frontierId: data.frontierId ?? null,
            snapshotSha256: doc.meta.sha256,
            observedAt: doc.meta.fetchedAt,
            candidates: kept,
          })
        : none
    if (data.baseline) return summary
    const tracked = summary.compared + summary.firstSeen > 0
    const changed = summary.events > 0 || (!tracked && data.contentChanged === true)
    const at = now()
    if (data.frontierId) {
      const fetcher = data.sourceId ?? run.sourceId
      await frontier.adapt(data.frontierId, run.id, changed, boundsOf(fetcher), at)
    }
    if (data.unit) {
      await cells.adapt(
        run.areaId,
        run.sourceId,
        data.unit,
        run.id,
        changed,
        boundsOf(run.sourceId),
        at,
      )
    }
    return summary
  }

  async function emit(run: RunInfo, data: JobData<'crawl-emit'>): Promise<string> {
    const sink = run.dryRun ? deps.dryRunSink : deps.sink
    const result = await sink.ingest(data.candidate)
    const outcome = outcomeCode(result.outcome)
    await store.bump(run.id, { emitted: 1, outcomes: { [outcome]: 1 } })
    return outcome
  }

  async function finalize(run: RunInfo): Promise<string> {
    if (run.jobsPending <= 0) {
      const budget = Object.keys(run.reasons).find((r) => r.startsWith('budget_'))
      if (budget) {
        await store.finishRun(run.id, 'stopped', budget)
      } else if (run.errors > 0 && run.emitted === 0) {
        // Nothing got through and something broke: say what, most frequent first.
        const [top] = Object.entries(run.reasons)
          .filter(
            ([code]) => !SKIP_CODES.has(code) && !METER_CODE.test(code) && code !== 'units_not_due',
          )
          .sort((a, b) => b[1] - a[1])
        await store.finishRun(run.id, 'failed', top?.[0] ?? 'errors')
      } else {
        await store.finishRun(run.id, 'succeeded', null)
      }
      return 'finished'
    }
    if (Date.parse(run.deadlineAt) <= now().getTime()) {
      await store.finishRun(run.id, 'stopped', 'deadline')
      return 'deadline'
    }
    await scheduleFinalize(run.id)
    return 'waiting'
  }

  async function scheduleFinalize(id: string) {
    await enqueue(QUEUES.finalize, { runId: id }, `finalize:${id}:${now().getTime()}`, {
      startAfterSeconds: deps.limits.finalizeEverySeconds,
      countPending: false,
    })
  }

  /** After a job failed for good: release its unit or frontier entry with a backoff. */
  async function releaseFailed(
    run: RunInfo,
    queue: QueueName,
    data: unknown,
    code: string,
    retryable: boolean,
  ) {
    if (queue === QUEUES.discover) {
      const d = data as JobData<'crawl-discover'>
      if (d.unit !== undefined)
        await cells.fail(run.areaId, run.sourceId, d.unit, run.id, code, now())
    } else if (queue === QUEUES.fetch) {
      const d = data as JobData<'crawl-fetch'>
      if (d.frontierId && code !== 'not_modified') {
        await frontier.fail(d.frontierId, run.id, code, retryable, now())
      }
    }
  }

  type WorkQueue =
    typeof QUEUES.discover | typeof QUEUES.fetch | typeof QUEUES.extract | typeof QUEUES.emit
  const workers: Record<WorkQueue, (run: RunInfo, data: unknown) => Promise<string>> = {
    [QUEUES.discover]: (run, d) => discover(run, d as JobData<'crawl-discover'>),
    [QUEUES.fetch]: (run, d) => fetchRef(run, d as JobData<'crawl-fetch'>),
    [QUEUES.extract]: (run, d) => extract(run, d as JobData<'crawl-extract'>),
    [QUEUES.emit]: (run, d) => emit(run, d as JobData<'crawl-emit'>),
  }

  // ---- public API ------------------------------------------------------------

  /**
   * Starts a crawl run: checks the area and the source, records the run, and enqueues
   * discovery and the finalizer. Throws a CrawlError with a code when the source is not
   * available (e.g. source_not_configured). `source` is a registry id.
   */
  async function startRun(input: {
    areaId: string
    source: string
    trigger: 'cli' | 'schedule' | 'api'
    dryRun: boolean
    maxPages?: number
    maxLlmTokens?: number
    /** Crawl units even when they are not due yet. */
    force?: boolean
    /** Most units (cells, localities) this run claims. */
    maxUnits?: number
  }): Promise<RunInfo> {
    if (!findArea(deps.areas, input.areaId)) throw new CrawlError('unknown_area', false)
    const adapter = deps.sources[input.source]
    if (!adapter) throw new CrawlError('unknown_source', false)
    const availability = adapter.availability()
    if (!availability.enabled) throw new CrawlError(availability.code, false)
    if (input.dryRun && adapter.paid) throw new CrawlError('dry_run_plan_only', false)
    const run = await store.createRun({
      areaId: input.areaId,
      source: adapter.kind,
      sourceId: adapter.id ?? adapter.kind,
      trigger: input.trigger,
      dryRun: input.dryRun,
      maxPages: input.maxPages ?? deps.limits.maxPagesPerRun,
      maxLlmTokens: input.maxLlmTokens ?? deps.limits.maxLlmTokensPerRun,
      deadlineAt: new Date(now().getTime() + deps.limits.runDeadlineMinutes * 60_000),
    })
    const d = { runId: run.id, force: input.force, maxUnits: input.maxUnits }
    await enqueue(QUEUES.discover, d, keyOf(QUEUES.discover, d))
    await scheduleFinalize(run.id)
    log({
      event: 'run_started',
      runId: run.id,
      areaId: run.areaId,
      source: run.sourceId,
      dryRun: run.dryRun,
    })
    return run
  }

  /**
   * Runs one job. Resolves when the job is finished (done, skipped, or failed
   * for good); rejects only to ask the queue for a retry.
   */
  async function handle(queue: QueueName, rawData: unknown, meta: JobMeta): Promise<string> {
    const parsed = JOB_SCHEMAS[queue].safeParse(rawData)
    if (!parsed.success) {
      log({ event: 'job_invalid', queue })
      return 'invalid_job'
    }
    const data = parsed.data

    if (queue === QUEUES.recrawl) {
      const d = data as JobData<'crawl-recrawl'>
      try {
        const run = await startRun({
          areaId: d.areaId,
          source: d.source,
          trigger: 'schedule',
          dryRun: false,
        })
        return `started:${run.id}`
      } catch (e) {
        if (e instanceof CrawlError && !e.retryable) {
          log({ event: 'recrawl_skipped', areaId: d.areaId, source: d.source, code: e.code })
          return e.code
        }
        throw e
      }
    }

    const id = (data as { runId: string }).runId
    const run = await store.getRun(id)
    if (!run) {
      log({ event: 'job_orphaned', queue, runId: id })
      return 'run_missing'
    }
    if (queue === QUEUES.finalize) {
      return run.status === 'running' ? finalize(run) : 'already_finished'
    }

    const key = keyOf(queue, data as JobData<typeof queue>)
    const terminal = async (outcome: string, delta: Parameters<CrawlStore['bump']>[1]) => {
      const first = await store.markJobDone({ key, queue, runId: run.id, outcome })
      await store.bump(run.id, first ? { jobsPending: -1, ...delta } : { jobsPending: -1 })
      return outcome
    }

    if (await store.isJobDone(key)) return terminal('duplicate', {})
    if (run.status !== 'running')
      return terminal('run_finished', { skipped: 1, reasons: { run_finished: 1 } })
    if (Date.parse(run.deadlineAt) <= now().getTime()) {
      await store.finishRun(run.id, 'stopped', 'deadline')
      return terminal('run_finished', { skipped: 1, reasons: { run_finished: 1 } })
    }

    try {
      const outcome = await workers[queue as WorkQueue](run, data)
      return terminal(outcome, {})
    } catch (e) {
      const err = e instanceof CrawlError ? e : null
      const code = err?.code ?? 'internal_error'
      const retryable = err ? err.retryable : true
      if (retryable && meta.retryCount < meta.retryLimit) {
        log({
          event: 'job_retry',
          queue,
          runId: run.id,
          code,
          attempt: meta.retryCount + 1,
          // An unexpected error is otherwise only visible when the last attempt fails.
          ...(err ? {} : { error: (e as Error)?.message }),
        })
        throw e
      }
      if (!err) log({ event: 'job_failed', queue, runId: run.id, error: (e as Error)?.message })
      await releaseFailed(run, queue, data, code, retryable)
      const skip = SKIP_CODES.has(code)
      return terminal(code, { [skip ? 'skipped' : 'errors']: 1, reasons: { [code]: 1 } })
    }
  }

  return { startRun, handle, keyOf }
}

export type Pipeline = ReturnType<typeof createPipeline>

const ORIGIN = /^[a-z][a-z0-9_]{1,40}$/

/** Tags every observation of a candidate with the registry source that produced it. */
export function withOrigin(candidate: VenueCandidate, origin: string): VenueCandidate {
  if (!ORIGIN.test(origin)) return candidate
  return { ...candidate, observations: candidate.observations.map((o) => ({ ...o, origin })) }
}
