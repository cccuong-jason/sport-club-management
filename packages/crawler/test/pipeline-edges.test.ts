import { describe, expect, test } from 'vitest'
import { memoryCellStore } from '../src/cells'
import { DEFAULT_LIMITS } from '../src/config'
import { CrawlError } from '../src/errors'
import type { Extractor } from '../src/extract/types'
import { memoryFrontier } from '../src/frontier'
import { createPipeline, QUEUES, type PipelineDeps } from '../src/pipeline'
import { dryRunSink, memoryIngestSink } from '../src/sink'
import type { FetchRef, RawDocument, SourceAdapter } from '../src/sources/types'
import { memoryBlobStore, memoryCrawlStore } from '../src/store'
import { fakeFetch, testHttp } from './helpers'
import { area, memoryQueue } from './pipeline-harness'

/*
 * Pipeline edges driven by a scripted adapter: refs of every shape, adapters switched off
 * mid-run, plain-text documents, extractor failures, finalizer timing and defaults.
 */

const doc = (ref: string, over: Partial<RawDocument> = {}): RawDocument => ({
  source: 'web_page',
  sourceRef: ref,
  url: /^https?:/.test(ref) ? ref : null,
  kind: 'html',
  contentType: 'text/plain',
  bytes: new TextEncoder().encode(`San bong da ${ref}\nDia chi: 1 Le Loi, Q.1\nSDT: 0900100009`),
  httpStatus: 200,
  fetchedAt: '2026-12-05T00:00:00.000Z',
  publishedAt: null,
  ...over,
})

function scripted(over: Partial<SourceAdapter> & { refs?: FetchRef[]; docs?: RawDocument[] } = {}) {
  const state = { enabled: true }
  const adapter: SourceAdapter = {
    id: 'scripted',
    kind: 'web_page',
    granularity: 'area',
    availability: () =>
      state.enabled ? { enabled: true } : { enabled: false, code: 'source_disabled' },
    discover: async () => ({ refs: over.refs ?? [], documents: over.docs ?? [] }),
    fetch: async (ref) => doc(ref.ref),
    map: () => null,
    ...over,
  }
  return { adapter, state }
}

function build(sources: Record<string, SourceAdapter>, over: Partial<PipelineDeps> = {}) {
  let t = Date.parse('2026-12-05T01:00:00.000Z')
  const store = memoryCrawlStore()
  const q = memoryQueue()
  const dry = dryRunSink()
  const deps: PipelineDeps = {
    store,
    blobs: memoryBlobStore(),
    enqueuer: q.enqueuer,
    sources,
    cells: memoryCellStore(),
    frontier: memoryFrontier(),
    extractor: rulesLike(),
    sink: memoryIngestSink(),
    dryRunSink: dry,
    areas: [area],
    keywords: {},
    httpFor: () => testHttp(fakeFetch(() => new Response(''))),
    limits: DEFAULT_LIMITS,
    now: () => new Date(t),
    ...over,
  }
  const pipeline = createPipeline(deps)
  return {
    pipeline,
    store,
    q,
    dry,
    deps,
    advance: (ms: number) => (t += ms),
    drain: () => q.drain(pipeline, () => (t += 1_000)),
  }
}

/** An extractor that reads one venue from any page, optionally with a token cost. */
function rulesLike(opts: { tokens?: number; truncated?: boolean; fail?: boolean } = {}): Extractor {
  return {
    id: 'scripted-extractor',
    availability: () => ({ enabled: true }),
    estimateTokens: () => opts.tokens ?? 0,
    async extract(input) {
      if (opts.fail)
        throw Object.assign(new CrawlError('extractor_failed', false), {
          usage: { inputTokens: 7, outputTokens: 1 },
        })
      return {
        page: {
          isVenuePage: true,
          postDate: null,
          venues: [
            {
              name: input.text.split('\n')[0]!,
              address: null,
              phones: ['0900100009'],
              zalo: [],
              website: null,
              prices: [],
              openingHours: null,
              pitchTypes: [],
              pitchCount: null,
              surface: null,
              lighting: null,
              parking: null,
              statusNotice: null,
              confidence: 0.5,
            },
          ],
        },
        usage: { inputTokens: opts.tokens ?? 0, outputTokens: 0 },
        truncated: opts.truncated ?? false,
      }
    },
  }
}

describe('refs of every shape', () => {
  test('ids go straight to fetch (once), disabled sources are skipped, bare URLs use the frontier', async () => {
    const off = scripted({ id: 'off' })
    off.state.enabled = false
    const { adapter } = scripted({
      refs: [
        { source: 'scripted', ref: 'id-1' },
        { source: 'scripted', ref: 'id-1' },
        { source: 'off', ref: 'id-2' },
        { source: 'nobody', ref: 'id-3' },
        { source: 'scripted', ref: 'https://a.vn/x' },
      ],
    })
    const s = build({ scripted: adapter, off: off.adapter })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const r = s.store.runs.get(run.id)!
    expect(r.status).toBe('succeeded')
    // id-1 once, the URL once: two plain-text pages, two candidates.
    expect(r.counters).toMatchObject({ discovered: 5, snapshots: 2, extracted: 2, candidates: 2 })
    expect(
      [...(s.deps.frontier as ReturnType<typeof memoryFrontier>).entries.values()].map(
        (e) => e.url,
      ),
    ).toEqual(['https://a.vn/x'])
  })

  test('related snapshots whose bytes are gone are left out; a missing snapshot is an error', async () => {
    const withImage = doc('id-9', {
      contentType: 'text/html',
      bytes: new TextEncoder().encode('<title>San bong</title><p>San bong da</p>'),
      related: [
        doc('img', { kind: 'image', contentType: 'image/jpeg', bytes: new Uint8Array([1, 2]) }),
      ],
    })
    const { adapter } = scripted({ docs: [withImage] })
    const s = build({ scripted: adapter })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    // Lose the image bytes before extraction runs.
    const blobs = s.deps.blobs as ReturnType<typeof memoryBlobStore>
    const origGet = blobs.get.bind(blobs)
    blobs.get = async (key) => (key.endsWith('.jpg') ? null : origGet(key))
    await s.drain()
    expect(s.store.runs.get(run.id)!.counters.candidates).toBe(1)
    const open = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
      force: true,
    })
    expect(
      await s.pipeline.handle(
        QUEUES.extract,
        { runId: open.id, snapshotKey: 'crawl/x/missing.html' },
        { retryCount: 0, retryLimit: 0 },
      ),
    ).toBe('snapshot_missing')
  })

  test('an unsupported content type fails the discovery job with a code', async () => {
    const { adapter } = scripted({ docs: [doc('id-1', { contentType: 'application/pdf' })] })
    const s = build({ scripted: adapter })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.store.runs.get(run.id)!.reasons).toMatchObject({ unsupported_content_type: 1 })
  })
})

describe('things changing under a run', () => {
  test('a source switched off after the start fails its jobs with its code', async () => {
    const sc = scripted({ refs: [{ source: 'scripted', ref: 'id-1' }] })
    const s = build({ scripted: sc.adapter })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    sc.state.enabled = false
    await s.drain()
    expect(s.store.runs.get(run.id)!.reasons).toMatchObject({ source_disabled: 1 })
    // A fetch job for an off source fails the same way; an unknown source too.
    sc.state.enabled = true
    const r2 = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
      force: true,
    })
    sc.state.enabled = false
    expect(
      await s.pipeline.handle(
        QUEUES.fetch,
        { runId: r2.id, source: 'scripted', ref: 'id-7' },
        { retryCount: 0, retryLimit: 0 },
      ),
    ).toBe('source_disabled')
    expect(
      await s.pipeline.handle(
        QUEUES.fetch,
        { runId: r2.id, source: 'nope', ref: 'id-7' },
        { retryCount: 0, retryLimit: 0 },
      ),
    ).toBe('unknown_source')
  })

  test('an area removed from the config fails discovery with unknown_area', async () => {
    const { adapter } = scripted()
    const areas = [area]
    const s = build({ scripted: adapter }, { areas })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    areas.pop()
    await s.drain()
    expect(s.store.runs.get(run.id)!).toMatchObject({
      status: 'failed',
      stopReason: 'unknown_area',
    })
  })

  test('unexpected errors are retried by the queue, then recorded as internal_error', async () => {
    const { adapter } = scripted({
      discover: async () => {
        throw new Error('boom')
      },
    })
    const events: Record<string, unknown>[] = []
    const s = build({ scripted: adapter }, { log: (e) => events.push(e) })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.store.runs.get(run.id)!).toMatchObject({
      status: 'failed',
      stopReason: 'internal_error',
    })
    expect(events.some((e) => e.event === 'job_failed' && e.error === 'boom')).toBe(true)
    expect(events.some((e) => e.event === 'job_retry' && e.error === 'boom')).toBe(true)
  })

  test('a recrawl that cannot start for a passing reason is retried by the queue', async () => {
    const { adapter } = scripted()
    const s = build({ scripted: adapter })
    const store = s.store
    store.createRun = async () => {
      throw new CrawlError('db_unavailable', true)
    }
    await expect(
      s.pipeline.handle(
        QUEUES.recrawl,
        { areaId: area.id, source: 'scripted' },
        { retryCount: 0, retryLimit: 3 },
      ),
    ).rejects.toMatchObject({ code: 'db_unavailable' })
  })
})

describe('extractor accounting', () => {
  test('truncated input is recorded; a failing extractor still settles the tokens it used', async () => {
    const page = doc('id-1', {
      contentType: 'text/html',
      bytes: new TextEncoder().encode('<title>San</title>San bong da'),
    })
    const a = build(
      { scripted: scripted({ docs: [page] }).adapter },
      { extractor: rulesLike({ tokens: 10, truncated: true }) },
    )
    const r1 = await a.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    await a.drain()
    expect(a.store.runs.get(r1.id)!.reasons).toMatchObject({ input_truncated: 1 })

    const b = build(
      { scripted: scripted({ docs: [page] }).adapter },
      { extractor: rulesLike({ tokens: 10, fail: true }) },
    )
    const r2 = await b.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    await b.drain()
    expect(b.store.runs.get(r2.id)!).toMatchObject({
      llmTokens: 8,
      llmReserved: 0,
      reasons: { extractor_failed: 1 },
    })
  })
})

describe('finalizer and defaults', () => {
  test('waits while jobs are pending, stops at the deadline', async () => {
    const { adapter } = scripted()
    const s = build({ scripted: adapter })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    expect(
      await s.pipeline.handle(QUEUES.finalize, { runId: run.id }, { retryCount: 0, retryLimit: 0 }),
    ).toBe('waiting')
    s.advance(DEFAULT_LIMITS.runDeadlineMinutes * 60_000 + 1)
    expect(
      await s.pipeline.handle(QUEUES.finalize, { runId: run.id }, { retryCount: 0, retryLimit: 0 }),
    ).toBe('deadline')
    expect(s.store.runs.get(run.id)!.stopReason).toBe('deadline')
  })

  test('a pipeline with only the required dependencies runs with its defaults', async () => {
    const { adapter } = scripted({ refs: [{ source: 'scripted', ref: 'https://a.vn/y' }] })
    const s = build({ scripted: adapter }, { now: undefined, log: undefined })
    const run = await s.pipeline.startRun({
      areaId: area.id,
      source: 'scripted',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.store.runs.get(run.id)!.status).toBe('succeeded')
    expect(s.pipeline.keyOf(QUEUES.finalize, { runId: 'r' })).toBe('crawl-finalize:{"runId":"r"}')
  })
})
