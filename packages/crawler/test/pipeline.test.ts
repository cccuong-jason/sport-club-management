import { describe, expect, test } from 'vitest'
import { Area } from '../src/area'
import { DEFAULT_LIMITS } from '../src/config'
import { CrawlError } from '../src/errors'
import { anthropicExtractor } from '../src/extract/anthropic'
import { rulesExtractor } from '../src/extract/rules'
import type { Extractor } from '../src/extract/types'
import type { FetchLike } from '../src/http'
import {
  createPipeline,
  outcomeCode,
  QUEUE_OPTIONS,
  QUEUES,
  type Enqueuer,
  type PipelineDeps,
  type QueueName,
} from '../src/pipeline'
import { dryRunSink, memoryIngestSink, type IngestSink } from '../src/sink'
import { buildSources } from '../src/sources'
import { memoryBlobStore, memoryCrawlStore, type BlobStore } from '../src/store'
import { fakeFetch, fixture, fixtureJson, html, json, testHttp } from './helpers'

const area = Area.parse({
  id: 'test-area',
  name: 'Test',
  bbox: { south: 10.7, west: 106.7, north: 10.72, east: 106.72 },
  cellSizeKm: 5,
  seeds: [],
})

type Job = { queue: QueueName; data: unknown; key: string; retryCount: number }

/**
 * A queue with pg-boss semantics that matter here: one queued-or-active job
 * per key, retries up to the queue's retryLimit, delayed jobs run last.
 */
function memoryQueue() {
  const jobs: Job[] = []
  const live = new Set<string>()
  const enqueuer: Enqueuer = {
    async send(queue, data, { key }) {
      if (live.has(key)) return false
      live.add(key)
      jobs.push({ queue, data, key, retryCount: 0 })
      return true
    },
  }
  const outcomes: { queue: QueueName; outcome: string }[] = []
  async function drain(
    p: { handle: ReturnType<typeof createPipeline>['handle'] },
    tick: () => void,
    maxSteps = 5_000,
  ) {
    for (let step = 0; step < maxSteps && jobs.length; step++) {
      // Finalizers are delayed: they run when nothing else is ready.
      const i = jobs.findIndex((j) => j.queue !== QUEUES.finalize)
      const [job] = jobs.splice(i === -1 ? 0 : i, 1)
      tick()
      try {
        const outcome = await p.handle(job!.queue, job!.data, {
          retryCount: job!.retryCount,
          retryLimit: QUEUE_OPTIONS[job!.queue].retryLimit,
        })
        live.delete(job!.key)
        outcomes.push({ queue: job!.queue, outcome })
      } catch {
        job!.retryCount++
        jobs.push(job!)
      }
    }
    return outcomes
  }
  return { enqueuer, drain, jobs, outcomes }
}

function setup(over: {
  fetch: FetchLike
  extractor?: Extractor
  sink?: IngestSink
  googlePlacesApiKey?: string
  limits?: Partial<PipelineDeps['limits']>
  seeds?: string[]
  blobs?: (store: ReturnType<typeof memoryCrawlStore>) => BlobStore
}) {
  let t = Date.parse('2026-12-03T08:00:00.000Z')
  const now = () => new Date(t)
  const store = memoryCrawlStore()
  const mem = memoryBlobStore()
  const blobs = over.blobs?.(store) ?? mem
  const q = memoryQueue()
  const sink = over.sink ?? memoryIngestSink()
  const dry = dryRunSink()
  const events: Record<string, unknown>[] = []
  const pipeline = createPipeline({
    store,
    blobs,
    enqueuer: q.enqueuer,
    sources: buildSources({
      googlePlacesApiKey: over.googlePlacesApiKey,
      webPage: {
        respectRobots: true,
        robotsAgent: 'test-crawler',
        maxImagesPerPage: 2,
        maxImageBytes: 100_000,
      },
    }),
    extractor: over.extractor ?? rulesExtractor(),
    sink,
    dryRunSink: dry,
    areas: [{ ...area, seeds: over.seeds ?? [] }],
    keywords: { google_places: ['football pitch'] },
    httpFor: (runId) => testHttp(over.fetch, {}, () => store.reservePage(runId)),
    limits: { ...DEFAULT_LIMITS, ...over.limits },
    now,
    log: (e) => events.push(e),
  })
  const drain = () => q.drain(pipeline, () => (t += 1_000))
  const run = (id: string) => store.runs.get(id)!
  return { pipeline, store, blobs: mem, q, sink, dry, drain, run, events }
}

const overpass = () =>
  fakeFetch(
    () =>
      new Response(fixture('overpass-district.json'), {
        headers: { 'content-type': 'application/json' },
      }),
  )

const recordedLlm = () => fixtureJson<Record<string, unknown>>('anthropic-extract-response.json')

/** Places search + details (details echo the requested id), the venue website, its price board. */
function placesWeb() {
  const pages = fixtureJson<{ pages: unknown[] }>('places-search.json').pages
  const details = fixtureJson<Record<string, unknown>>('places-details.json')
  return fakeFetch((url, init) => {
    if (url.includes(':searchText')) {
      const body = JSON.parse(String(init!.body)) as { pageToken?: string }
      return json(body.pageToken ? pages[1] : pages[0])
    }
    const place = /\/v1\/places\/([^?]+)/.exec(url)
    if (place)
      return json({
        ...details,
        id: place[1],
        displayName: { text: `Place ${place[1]!.slice(-1)}` },
      })
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
    if (url.endsWith('.jpg'))
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 1]), {
        headers: { 'content-type': 'image/jpeg' },
      })
    return html(fixture('web-page-prices.html'))
  })
}

describe('pipeline', () => {
  test('osm dry run: one discovery snapshot, three candidates, nothing sent', async () => {
    const s = setup({ fetch: overpass() })
    const started = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const r = s.run(started.id)
    expect(r.status).toBe('succeeded')
    expect(r.jobsPending).toBe(0)
    expect(r.counters).toMatchObject({
      discovered: 1,
      snapshots: 1,
      extracted: 1,
      candidates: 3,
      emitted: 3,
      skipped: 1,
    })
    expect(r.outcomes).toEqual({ dry_run: 3 })
    expect(r.reasons).toEqual({ unnamed: 1 })
    expect(s.dry.received).toHaveLength(3)
    expect((s.sink as ReturnType<typeof memoryIngestSink>).received).toHaveLength(0)
    expect(s.blobs.size()).toBe(1)
    expect(s.events[0]).toMatchObject({ event: 'run_started', dryRun: true })
  })

  test('osm real run sends to the sink; a second run updates the same venues', async () => {
    const s = setup({ fetch: overpass() })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: false,
    })
    await s.drain()
    const b = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'schedule',
      dryRun: false,
    })
    await s.drain()
    expect(s.run(a.id).outcomes).toEqual({ created: 3 })
    expect(s.run(b.id).outcomes).toEqual({ updated: 3 })
    // Same bytes, same content-addressed snapshot.
    expect(s.blobs.size()).toBe(1)
  })

  test('places + web page + LLM: details, follow-up website, price board, token accounting', async () => {
    const llm = fakeFetch(() => json(recordedLlm()))
    const s = setup({
      fetch: placesWeb(),
      googlePlacesApiKey: 'test-key',
      extractor: anthropicExtractor({ apiKey: 'test-llm-key', fetch: llm, maxRetries: 0 }),
    })
    const started = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'google_places',
      trigger: 'cli',
      dryRun: false,
    })
    await s.drain()
    const r = s.run(started.id)
    expect(r.status).toBe('succeeded')
    // 3 places, and one website shared by all three: fetched and extracted once.
    expect(r.outcomes).toEqual({ created: 4 })
    expect(r.counters).toMatchObject({ discovered: 3, candidates: 4, emitted: 4 })
    expect(llm.calls).toHaveLength(1)
    const sent = JSON.parse(String(llm.calls[0]!.init!.body)) as {
      messages: { content: { type: string }[] }[]
    }
    expect(sent.messages[0]!.content.map((c) => c.type)).toEqual(['image', 'text'])
    expect(r.llmTokens).toBe(2300 + 640)
    expect(r.llmReserved).toBe(0)
    const web = (s.sink as ReturnType<typeof memoryIngestSink>).received.find(
      (c) => c.source === 'web_page',
    )!
    expect(web.observations.every((o) => o.extractor === 'llm-haiku-5.5@prompt-v1')).toBe(true)
    expect(web.observations.every((o) => o.evidenceKey?.startsWith('crawl/web-page/'))).toBe(true)
  })

  test('the token budget stops LLM calls and the run says why', async () => {
    const llm = fakeFetch(() => json(recordedLlm()))
    const s = setup({
      fetch: placesWeb(),
      googlePlacesApiKey: 'test-key',
      extractor: anthropicExtractor({ apiKey: 'k', fetch: llm, maxRetries: 0 }),
      limits: { maxLlmTokensPerRun: 1_000 },
    })
    const started = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'google_places',
      trigger: 'cli',
      dryRun: false,
    })
    await s.drain()
    const r = s.run(started.id)
    expect(llm.calls).toHaveLength(0)
    expect(r.status).toBe('stopped')
    expect(r.stopReason).toBe('budget_tokens')
    expect(r.reasons).toMatchObject({ budget_tokens: 1 })
    expect(r.outcomes).toEqual({ created: 3 })
  })

  test('the page budget caps requests per run', async () => {
    const f = placesWeb()
    const s = setup({ fetch: f, googlePlacesApiKey: 'k', limits: { maxPagesPerRun: 3 } })
    const started = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'google_places',
      trigger: 'cli',
      dryRun: false,
    })
    await s.drain()
    const r = s.run(started.id)
    expect(f.calls.filter((c) => !c.url.endsWith('/robots.txt'))).toHaveLength(3)
    expect(r.status).toBe('stopped')
    expect(r.stopReason).toBe('budget_pages')
  })

  test('retryable errors are retried with the queue, then counted when they persist', async () => {
    let calls = 0
    const flaky = fakeFetch(() => {
      calls++
      return calls === 1
        ? new Response('', { status: 503 })
        : new Response(fixture('overpass-district.json'), {
            headers: { 'content-type': 'application/json' },
          })
    })
    const s = setup({ fetch: flaky })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.run(a.id).status).toBe('succeeded')
    expect(s.run(a.id).outcomes).toEqual({ dry_run: 3 })
    expect(s.events.some((e) => e.event === 'job_retry' && e.code === 'upstream_busy')).toBe(true)

    const down = setup({ fetch: fakeFetch(() => new Response('', { status: 503 })) })
    const b = await down.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await down.drain()
    const r = down.run(b.id)
    expect(r.status).toBe('failed')
    expect(r.stopReason).toBe('upstream_busy')
    expect(r.counters.errors).toBe(1)
    expect(r.reasons).toEqual({ upstream_busy: 1 })
    expect(r.jobsPending).toBe(0)
  })

  test('ingest failures that will not succeed are errors, not retries', async () => {
    const sink: IngestSink = {
      async ingest() {
        throw new CrawlError('ingest_validation_failed', false)
      },
    }
    const s = setup({ fetch: overpass(), sink })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: false,
    })
    await s.drain()
    expect(s.run(a.id).counters.errors).toBe(3)
    expect(s.run(a.id).reasons).toMatchObject({ ingest_validation_failed: 3 })
  })

  test('a job that already ran is skipped (idempotency key)', async () => {
    const s = setup({ fetch: overpass() })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const data = { runId: a.id }
    const before = { ...s.run(a.id).counters }
    // Redelivery after the run: the done key answers first.
    expect(await s.pipeline.handle(QUEUES.discover, data, { retryCount: 0, retryLimit: 1 })).toBe(
      'duplicate',
    )
    expect(s.run(a.id).counters).toEqual(before)
    expect(s.pipeline.keyOf(QUEUES.discover, data)).toBe(`discover:${a.id}:area`)
  })

  test('jobs for a finished run are skipped; malformed jobs and unknown runs are dropped', async () => {
    const s = setup({ fetch: overpass() })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await s.store.finishRun(a.id, 'stopped', 'manual')
    await s.drain()
    expect(s.run(a.id).reasons).toEqual({ run_finished: 1 })
    expect(
      await s.pipeline.handle(QUEUES.fetch, { runId: 'x' }, { retryCount: 0, retryLimit: 0 }),
    ).toBe('invalid_job')
    expect(
      await s.pipeline.handle(QUEUES.discover, { runId: 'nope' }, { retryCount: 0, retryLimit: 0 }),
    ).toBe('run_missing')
    expect(
      await s.pipeline.handle(QUEUES.finalize, { runId: a.id }, { retryCount: 0, retryLimit: 0 }),
    ).toBe('already_finished')
  })

  test('a run past its deadline stops', async () => {
    const s = setup({ fetch: overpass(), limits: { runDeadlineMinutes: 0 } })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.run(a.id).status).toBe('stopped')
    expect(s.run(a.id).stopReason).toBe('deadline')
  })

  test('start fails with a code for unknown areas and unavailable sources', async () => {
    const s = setup({ fetch: overpass() })
    const start = (areaId: string, source: 'osm' | 'google_places' | 'tiktok' | 'directory_site') =>
      s.pipeline
        .startRun({ areaId, source, trigger: 'cli', dryRun: true })
        .catch((e: unknown) => (e as CrawlError).code)
    expect(await start('nowhere', 'osm')).toBe('unknown_area')
    expect(await start('test-area', 'google_places')).toBe('source_not_configured')
    expect(await start('test-area', 'tiktok')).toBe('source_not_configured')
    expect(await start('test-area', 'directory_site')).toBe('source_not_implemented')
    expect(s.store.runs.size).toBe(0)
  })

  test('scheduled recrawls start a run; unavailable sources are logged and skipped', async () => {
    const s = setup({ fetch: overpass() })
    const started = await s.pipeline.handle(
      QUEUES.recrawl,
      { areaId: 'test-area', source: 'osm' },
      { retryCount: 0, retryLimit: 0 },
    )
    expect(started).toMatch(/^started:/)
    await s.drain()
    const [r] = [...s.store.runs.values()]
    expect(r!.status).toBe('succeeded')
    expect(r!.dryRun).toBe(false)
    expect(
      await s.pipeline.handle(
        QUEUES.recrawl,
        { areaId: 'test-area', source: 'google_places' },
        { retryCount: 0, retryLimit: 0 },
      ),
    ).toBe('source_not_configured')
  })

  test('web page seeds go through robots, fetch and the rules extractor', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/robots.txt')
        ? new Response('', { status: 404 })
        : html(fixture('web-page-transfer.html')),
    )
    const s = setup({ fetch: f, seeds: ['https://zeta.example/'] })
    const a = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'web_page',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    const [c] = s.dry.received
    expect(c!.observations.find((o) => o.field === 'status')).toMatchObject({
      value: 'closed',
      extractor: 'rules-v1',
    })
    expect(s.run(a.id).status).toBe('succeeded')
  })

  test('outcome codes are short snake_case', () => {
    expect(outcomeCode('Created')).toBe('created')
    expect(outcomeCode('merged-into venue')).toBe('merged_into_venue')
    expect(outcomeCode('123')).toBe('other')
  })
})

describe('raw documents by content (ADR 0034)', () => {
  const osmRun = async (s: ReturnType<typeof setup>) => {
    const started = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'osm',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    return s.run(started.id)
  }

  test('snapshot rows are saved before their bytes, and bytes are read back by sha256', async () => {
    const order: string[] = []
    const s = setup({
      fetch: placesWeb(),
      googlePlacesApiKey: 'test-key',
      blobs: (store) => {
        const inner = memoryBlobStore()
        const saveSnapshots = store.saveSnapshots.bind(store)
        store.saveSnapshots = async (list) => {
          order.push(...list.map((m) => `row:${m.sha256}`))
          await saveSnapshots(list)
        }
        return {
          async put(bytes) {
            const r = await inner.put(bytes)
            order.push(`bytes:${r.sha256}`)
            return r
          },
          get: (sha) => inner.get(sha),
        }
      },
    })
    const started = await s.pipeline.startRun({
      areaId: 'test-area',
      source: 'google_places',
      trigger: 'cli',
      dryRun: true,
    })
    await s.drain()
    expect(s.run(started.id).status).toBe('succeeded')
    const puts = order.filter((o) => o.startsWith('bytes:'))
    expect(puts.length).toBeGreaterThan(0)
    for (const p of puts) {
      const sha = p.slice('bytes:'.length)
      expect(order.indexOf(`row:${sha}`)).toBeLessThan(order.indexOf(p))
    }
  })

  test('the same bytes in one tree are written once', async () => {
    let puts = 0
    const s = setup({
      fetch: overpass(),
      blobs: () => {
        const inner = memoryBlobStore()
        return {
          put: (b) => (puts++, inner.put(b)),
          get: (sha) => inner.get(sha),
        }
      },
    })
    await osmRun(s)
    await osmRun(s)
    // One put per stored document; the store itself is idempotent across runs.
    expect(puts).toBe(2)
  })

  test('a failed byte write fails the job; the retry writes rows and bytes again', async () => {
    const inner = memoryBlobStore()
    let failures = 1
    const s = setup({
      fetch: overpass(),
      blobs: () => ({
        async put(bytes) {
          if (failures-- > 0) throw new Error('store down')
          return inner.put(bytes)
        },
        get: (sha) => inner.get(sha),
      }),
    })
    const r = await osmRun(s)
    expect(r.status).toBe('succeeded')
    expect(r.counters).toMatchObject({ candidates: 3 })
    expect(inner.size()).toBe(1)
  })

  test('a store that names bytes differently is refused (retryable, then the job fails)', async () => {
    const s = setup({
      fetch: overpass(),
      blobs: () => ({
        put: async () => ({ sha256: '0'.repeat(64) }),
        get: async () => null,
      }),
    })
    const r = await osmRun(s)
    expect(r.counters.candidates ?? 0).toBe(0)
    expect(r.reasons).toMatchObject({ blob_store_mismatch: 1 })
  })

  test('a row whose bytes are gone is snapshot_missing at extract time', async () => {
    const s = setup({
      fetch: overpass(),
      blobs: () => ({
        put: async (b) => memoryBlobStore().put(b),
        get: async () => null,
      }),
    })
    const r = await osmRun(s)
    expect(r.reasons).toMatchObject({ snapshot_missing: 1 })
  })
})
