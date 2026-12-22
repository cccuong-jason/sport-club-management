import { Area } from '../src/area'
import { memoryCellStore } from '../src/cells'
import { DEFAULT_LIMITS } from '../src/config'
import { rulesExtractor } from '../src/extract/rules'
import type { Extractor } from '../src/extract/types'
import { memoryFrontier } from '../src/frontier'
import type { FetchLike } from '../src/http'
import {
  createPipeline,
  QUEUE_OPTIONS,
  QUEUES,
  type Enqueuer,
  type PipelineDeps,
  type QueueName,
} from '../src/pipeline'
import { dryRunSink, memoryIngestSink, type IngestSink } from '../src/sink'
import { buildSources, type SourcesConfig } from '../src/sources'
import { loadRegistryConfig, urlRouter, type SourceDefinition } from '../src/registry'
import { memoryBlobStore, memoryCrawlStore, type BlobStore } from '../src/store'
import { testHttp } from './helpers'

/*
 * The pipeline over in-memory stores and a queue with pg-boss semantics, for flow tests.
 */

export const area = Area.parse({
  id: 'test-area',
  name: 'Test',
  // Covers the pins of the recorded Overpass answer (test/fixtures/overpass-district.json).
  bbox: { south: 10.7, west: 106.7, north: 10.744, east: 106.744 },
  cellSizeKm: 5,
  seeds: [],
})

type Job = { queue: QueueName; data: unknown; key: string; retryCount: number }

/**
 * A queue with pg-boss semantics that matter here: one queued-or-active job
 * per key, retries up to the queue's retryLimit, delayed jobs run last.
 */
export function memoryQueue() {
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

export function setup(over: {
  fetch: FetchLike
  extractor?: Extractor
  sink?: IngestSink
  googlePlacesApiKey?: string
  limits?: Partial<PipelineDeps['limits']>
  seeds?: string[]
  /** Areas instead of the one test area. */
  areas?: Area[]
  /** Registry rows (defaults to config/sources.json) and routing by them. */
  registry?: SourceDefinition[]
  route?: boolean
  exa?: SourcesConfig['exa']
  env?: Record<string, string>
  /** Wraps the store's blob writes (ordering tests); the memory store stays the one returned. */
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
  const cells = memoryCellStore()
  const frontier = memoryFrontier()
  const pipeline = createPipeline({
    store,
    blobs,
    cells,
    frontier,
    enqueuer: q.enqueuer,
    route: over.route
      ? urlRouter(loadRegistryConfig(), over.registry ?? loadRegistryConfig().sources)
      : undefined,
    sourceIntervalMs: (id) =>
      (over.registry ?? loadRegistryConfig().sources).find((d) => d.id === id)?.rateLimitMs ??
      2_000,
    recrawlDays: (id) =>
      (over.registry ?? loadRegistryConfig().sources).find((d) => d.id === id)?.recrawlDays ?? 30,
    sources: buildSources({
      registry: over.registry,
      env: over.env,
      exa: over.exa,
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
    areas: over.areas ?? [{ ...area, seeds: over.seeds ?? [] }],
    keywords: { google_places: ['football pitch'] },
    httpFor: (runId) => testHttp(over.fetch, {}, () => store.reservePage(runId)),
    limits: { ...DEFAULT_LIMITS, ...over.limits },
    now,
    log: (e) => events.push(e),
  })
  const drain = () => q.drain(pipeline, () => (t += 1_000))
  const run = (id: string) => store.runs.get(id)!
  return {
    pipeline,
    store,
    blobs: mem,
    q,
    sink,
    dry,
    drain,
    run,
    events,
    cells,
    frontier,
    now,
    advance: (ms: number) => (t += ms),
  }
}
