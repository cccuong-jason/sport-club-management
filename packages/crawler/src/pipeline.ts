import { z } from 'zod'
import { venueCandidate, type VenueCandidate } from '@scm/contract'
import { findArea, gridCells, type Area } from './area'
import { candidateKey, sha256Hex } from './candidates'
import { CrawlError } from './errors'
import type { UsageCarrier } from './extract/anthropic'
import { pageToCandidates } from './extract/to-candidates'
import type { ExtractImage, Extractor } from './extract/types'
import { htmlToText, pageTitle } from './html'
import type { Http } from './http'
import type { IngestSink } from './sink'
import type {
  FetchRef,
  MapResult,
  RawDocument,
  SourceAdapter,
  StoredDocument,
} from './sources/types'
import type { BlobStore, CrawlSourceKind, CrawlStore, RunInfo, SnapshotMeta } from './store'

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

const crawlSource = z.enum([
  'google_places',
  'osm',
  'web_page',
  'facebook_page',
  'tiktok',
  'directory_site',
])
const runId = z.string().min(1).max(64)

export const JOB_SCHEMAS = {
  'crawl-discover': z.object({ runId, cellIndex: z.number().int().min(0).optional() }),
  'crawl-fetch': z.object({
    runId,
    source: crawlSource,
    ref: z.string().min(1).max(2048),
    url: z.string().max(2048).optional(),
  }),
  'crawl-extract': z.object({
    runId,
    snapshotKey: z.string().min(1).max(512),
    /** When this run fetched it; the snapshot row keeps the first fetch of these bytes. */
    fetchedAt: z.iso.datetime({ offset: true }).optional(),
  }),
  'crawl-emit': z.object({ runId, candidate: venueCandidate }),
  'crawl-finalize': z.object({ runId }),
  'crawl-recrawl': z.object({ areaId: z.string().min(1).max(64), source: crawlSource }),
} satisfies Record<QueueName, z.ZodType>
export type JobData<Q extends QueueName> = z.infer<(typeof JOB_SCHEMAS)[Q]>

export interface Enqueuer {
  /** Returns false when a job with this key is already queued or active. */
  send<Q extends QueueName>(
    queue: Q,
    data: JobData<Q>,
    opts: { key: string; startAfterSeconds?: number },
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
  sources: Record<CrawlSourceKind, SourceAdapter>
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
  'robots_disallowed',
  'budget_pages',
  'budget_tokens',
  'not_found',
  'unsupported_content_type',
  'too_large',
  'run_finished',
  'source_not_configured',
  'source_not_implemented',
  'extractor_not_configured',
])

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
  const { store } = deps

  /** Enqueues a job, counting it as pending on its run until it reaches a terminal state. */
  async function enqueue<Q extends QueueName>(
    queue: Q,
    data: JobData<Q>,
    key: string,
    opts: { startAfterSeconds?: number; countPending?: boolean } = {},
  ): Promise<boolean> {
    const count = opts.countPending !== false && 'runId' in data
    if (await store.isJobDone(key)) return false
    const id = (data as { runId?: string }).runId
    if (count && id) await store.bump(id, { jobsPending: 1 })
    const sent = await deps.enqueuer.send(queue, data, {
      key,
      startAfterSeconds: opts.startAfterSeconds,
    })
    if (!sent && count && id) await store.bump(id, { jobsPending: -1 })
    return sent
  }

  function keyOf<Q extends QueueName>(queue: Q, data: JobData<Q>): string {
    const d = data as Record<string, unknown>
    switch (queue) {
      case QUEUES.discover:
        return `discover:${d.runId}:${d.cellIndex ?? 'area'}`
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

  async function storeDocuments(run: RunInfo, docs: RawDocument[]): Promise<SnapshotMeta[]> {
    return storeRawDocuments(deps, run.id, docs)
  }

  async function enqueueFetches(run: RunInfo, refs: FetchRef[]) {
    let n = 0
    for (const ref of refs) {
      if (!deps.sources[ref.source]?.availability().enabled) continue
      const data = { runId: run.id, source: ref.source, ref: ref.ref, url: ref.url }
      if (await enqueue(QUEUES.fetch, data, keyOf(QUEUES.fetch, data))) n++
    }
    return n
  }

  async function enqueueExtract(run: RunInfo, meta: SnapshotMeta) {
    const data = { runId: run.id, snapshotKey: meta.key, fetchedAt: meta.fetchedAt }
    await enqueue(QUEUES.extract, data, keyOf(QUEUES.extract, data))
  }

  // ---- handlers ------------------------------------------------------------

  async function discover(run: RunInfo, data: JobData<'crawl-discover'>): Promise<string> {
    const adapter = deps.sources[run.source]
    const availability = adapter.availability()
    if (!availability.enabled) throw new CrawlError(availability.code, false)
    const area = findArea(deps.areas, run.areaId)
    if (!area) throw new CrawlError('unknown_area', false)

    if (adapter.granularity === 'cell' && data.cellIndex === undefined) {
      for (const cell of gridCells(area)) {
        const d = { runId: run.id, cellIndex: cell.index }
        await enqueue(QUEUES.discover, d, keyOf(QUEUES.discover, d))
      }
      return 'fanned_out'
    }
    const cell =
      data.cellIndex === undefined
        ? null
        : (gridCells(area).find((c) => c.index === data.cellIndex) ?? null)
    if (data.cellIndex !== undefined && !cell) throw new CrawlError('unknown_cell', false)

    const result = await adapter.discover({
      http: deps.httpFor(run.id),
      area,
      cell,
      keywords: deps.keywords[run.source] ?? [],
      now,
    })
    for (const meta of await storeDocuments(run, result.documents)) {
      await enqueueExtract(run, meta)
    }
    await enqueueFetches(run, result.refs)
    await store.bump(run.id, { discovered: result.refs.length + result.documents.length })
    return 'discovered'
  }

  async function fetchRef(run: RunInfo, data: JobData<'crawl-fetch'>): Promise<string> {
    const adapter = deps.sources[data.source]
    const availability = adapter.availability()
    if (!availability.enabled) throw new CrawlError(availability.code, false)
    const doc = await adapter.fetch(
      { source: data.source, ref: data.ref, url: data.url },
      { http: deps.httpFor(run.id), now },
    )
    const [meta] = await storeDocuments(run, [doc])
    await enqueueExtract(run, meta!)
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
    const input = { url: doc.meta.url, text, title: isHtml ? pageTitle(raw) : null, images }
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
    const adapter = deps.sources[doc.meta.source]
    const mapped = adapter.map(doc) ?? (await runExtractor(run, doc))
    for (const candidate of mapped.candidates) {
      const d = { runId: run.id, candidate }
      await enqueue(QUEUES.emit, d, keyOf(QUEUES.emit, d))
    }
    await enqueueFetches(run, mapped.followUps)
    await store.bump(run.id, {
      extracted: 1,
      candidates: mapped.candidates.length,
      skipped: mapped.skipped.length,
      reasons: countBy(mapped.skipped),
    })
    return 'extracted'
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
          .filter(([code]) => !SKIP_CODES.has(code))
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

  // ---- public API ------------------------------------------------------------

  /**
   * Starts a crawl run: checks the area and the source, records the run, and
   * enqueues discovery and the finalizer. Throws a CrawlError with a code when
   * the source is not available (e.g. source_not_configured).
   */
  async function startRun(input: {
    areaId: string
    source: CrawlSourceKind
    trigger: 'cli' | 'schedule' | 'api'
    dryRun: boolean
    maxPages?: number
    maxLlmTokens?: number
  }): Promise<RunInfo> {
    if (!findArea(deps.areas, input.areaId)) throw new CrawlError('unknown_area', false)
    const adapter = deps.sources[input.source]
    if (!adapter) throw new CrawlError('unknown_source', false)
    const availability = adapter.availability()
    if (!availability.enabled) throw new CrawlError(availability.code, false)
    const run = await store.createRun({
      areaId: input.areaId,
      source: input.source,
      trigger: input.trigger,
      dryRun: input.dryRun,
      maxPages: input.maxPages ?? deps.limits.maxPagesPerRun,
      maxLlmTokens: input.maxLlmTokens ?? deps.limits.maxLlmTokensPerRun,
      deadlineAt: new Date(now().getTime() + deps.limits.runDeadlineMinutes * 60_000),
    })
    const d = { runId: run.id }
    await enqueue(QUEUES.discover, d, keyOf(QUEUES.discover, d))
    await scheduleFinalize(run.id)
    log({
      event: 'run_started',
      runId: run.id,
      areaId: run.areaId,
      source: run.source,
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
      let outcome: string
      switch (queue) {
        case QUEUES.discover:
          outcome = await discover(run, data as JobData<'crawl-discover'>)
          break
        case QUEUES.fetch:
          outcome = await fetchRef(run, data as JobData<'crawl-fetch'>)
          break
        case QUEUES.extract:
          outcome = await extract(run, data as JobData<'crawl-extract'>)
          break
        case QUEUES.emit:
          outcome = await emit(run, data as JobData<'crawl-emit'>)
          break
        default:
          return 'unknown_queue'
      }
      return terminal(outcome, {})
    } catch (e) {
      const err = e instanceof CrawlError ? e : null
      const code = err?.code ?? 'internal_error'
      const retryable = err ? err.retryable : true
      if (retryable && meta.retryCount < meta.retryLimit) {
        log({ event: 'job_retry', queue, runId: run.id, code, attempt: meta.retryCount + 1 })
        throw e
      }
      if (!err) log({ event: 'job_failed', queue, runId: run.id, error: (e as Error)?.message })
      const skip = SKIP_CODES.has(code)
      return terminal(code, { [skip ? 'skipped' : 'errors']: 1, reasons: { [code]: 1 } })
    }
  }

  return { startRun, handle, keyOf }
}

export type Pipeline = ReturnType<typeof createPipeline>
