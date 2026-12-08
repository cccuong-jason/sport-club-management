import { describe, expect, test } from 'vitest'
import { memoryCellStore } from '../src/cells'
import { DEFAULT_LIMITS } from '../src/config'
import { CrawlError } from '../src/errors'
import type { Extractor } from '../src/extract/types'
import { memoryFrontier } from '../src/frontier'
import { createPipeline, type PipelineDeps } from '../src/pipeline'
import { recrawlBounds } from '../src/schedule'
import { dryRunSink, memoryIngestSink } from '../src/sink'
import type { RawDocument, SourceAdapter } from '../src/sources/types'
import {
  memoryBlobStore,
  memoryCrawlStore,
  type ChangeSummary,
  type ChangeTracker,
} from '../src/store'
import { fakeFetch, testHttp } from './helpers'
import { area, memoryQueue } from './pipeline-harness'

/*
 * Change detection and the adaptive schedule in the pipeline (ADR 0036): which documents go
 * to the change tracker, how a page (frontier entry) or a unit (crawl cell) is adapted from
 * the outcome, and that a first read is only a baseline.
 */

const HOUR = 3_600_000
const PAGE = 'https://a.vn/san-1'

function textDoc(ref: string, body: string, fetchedAt: string): RawDocument {
  return {
    source: 'web_page',
    sourceRef: ref,
    url: /^https?:/.test(ref) ? ref : null,
    kind: 'html',
    contentType: 'text/plain',
    bytes: new TextEncoder().encode(body),
    httpStatus: 200,
    fetchedAt,
    publishedAt: null,
  }
}

/** One venue per page, unless the page says "listing". */
const extractor: Extractor = {
  id: 'one-venue',
  availability: () => ({ enabled: true }),
  estimateTokens: () => 0,
  async extract(input) {
    const listing = input.text.startsWith('listing')
    return {
      page: {
        isVenuePage: !listing,
        postDate: null,
        venues: listing
          ? []
          : [
              {
                name: 'San A',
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
      usage: { inputTokens: 0, outputTokens: 0 },
      truncated: false,
    }
  },
}

/** A tracker that answers from a script: one summary per call, in order. */
function scriptedTracker(answers: Partial<ChangeSummary>[]) {
  const calls: Parameters<ChangeTracker['record']>[0][] = []
  const tracker: ChangeTracker = {
    async record(input) {
      calls.push(input)
      const a = answers[calls.length - 1] ?? {}
      return { compared: 0, firstSeen: 0, events: 0, byKind: {}, ...a }
    },
  }
  return { tracker, calls }
}

function build(adapter: SourceAdapter, over: Partial<PipelineDeps> = {}) {
  let t = Date.parse('2026-12-05T01:00:00.000Z')
  const store = memoryCrawlStore()
  const q = memoryQueue()
  const frontier = memoryFrontier()
  const cells = memoryCellStore()
  const deps: PipelineDeps = {
    store,
    blobs: memoryBlobStore(),
    enqueuer: q.enqueuer,
    sources: { [adapter.id!]: adapter },
    cells,
    frontier,
    extractor,
    sink: memoryIngestSink(),
    dryRunSink: dryRunSink(),
    areas: [area],
    keywords: {},
    httpFor: () => testHttp(fakeFetch(() => new Response(''))),
    limits: DEFAULT_LIMITS,
    recrawlDays: () => 30,
    now: () => new Date(t),
    ...over,
  }
  const pipeline = createPipeline(deps)
  return {
    pipeline,
    store,
    frontier,
    cells,
    now: () => new Date(t),
    advance: (ms: number) => (t += ms),
    async crawl(force = false) {
      const run = await pipeline.startRun({
        areaId: area.id,
        source: adapter.id!,
        trigger: 'cli',
        dryRun: false,
        force,
      })
      await q.drain(pipeline, () => (t += 1_000))
      return store.runs.get(run.id)!
    },
  }
}

/** Discovers one page; the page's body is whatever `body.value` holds at fetch time. */
function pageSource(body: { value: string; notModified?: boolean }) {
  const adapter: SourceAdapter = {
    id: 'scripted',
    kind: 'web_page',
    granularity: 'area',
    availability: () => ({ enabled: true }),
    discover: async () => ({ refs: [{ source: 'scripted', ref: PAGE }], documents: [] }),
    fetch: async (ref, ctx) => {
      if (body.notModified && ctx.conditional) throw new CrawlError('not_modified', false)
      return textDoc(ref.ref, body.value, ctx.now().toISOString())
    },
    map: () => null,
  }
  return adapter
}

const entryOf = async (s: ReturnType<typeof build>) => [...s.frontier.entries.values()][0]!

describe('pages (frontier entries)', () => {
  test('first fetch is the baseline; unchanged backs off; a change halves and raises priority', async () => {
    const body = { value: 'San A v1' }
    const { tracker, calls } = scriptedTracker([
      { firstSeen: 1 },
      { compared: 1 },
      { compared: 1, events: 2, byKind: { price_changed: 1, phone_changed: 1 } },
    ])
    const s = build(pageSource(body), { changes: tracker })

    await s.crawl()
    let e = await entryOf(s)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      sourceId: 'scripted',
      areaId: area.id,
      unitKey: null,
      frontierId: e.id,
      observedAt: e.lastFetchedAt,
    })
    expect(calls[0]!.snapshotSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(calls[0]!.candidates).toHaveLength(1)
    expect(e).toMatchObject({ recrawlHours: null, adaptedRunId: null, priority: 50 })
    expect(Date.parse(e.dueAt!) - Date.parse(e.lastFetchedAt!)).toBe(720 * HOUR)

    s.advance(720 * HOUR)
    await s.crawl()
    e = await entryOf(s)
    expect(e).toMatchObject({ recrawlHours: 1080, unchangedStreak: 1, changeCount: 0 })
    expect(Date.parse(e.dueAt!) - Date.parse(e.lastFetchedAt!)).toBe(1080 * HOUR)

    s.advance(1080 * HOUR)
    body.value = 'San A v2'
    const run3 = await s.crawl()
    e = await entryOf(s)
    expect(e).toMatchObject({ recrawlHours: 540, unchangedStreak: 0, changeCount: 1, priority: 60 })
    expect(Date.parse(e.dueAt!) - Date.parse(e.lastFetchedAt!)).toBe(540 * HOUR)
    // The run counts what changed.
    const outcomes = run3.outcomes
    expect(outcomes).toMatchObject({ price_changed: 1, phone_changed: 1 })
  })

  test('a 304 counts as unchanged (after the baseline)', async () => {
    const body = { value: 'San A', notModified: false }
    const s = build(pageSource(body))
    await s.crawl()
    s.advance(720 * HOUR)
    body.notModified = true
    await s.crawl()
    expect(await entryOf(s)).toMatchObject({ recrawlHours: 1080, unchangedStreak: 1 })
  })

  test('a 304 on a page never fetched before adapts nothing', async () => {
    const body = { value: 'San A', notModified: true }
    const s = build(pageSource(body))
    // The scripted site answers 304 to any conditional request, even the first one.
    await s.crawl()
    expect(await entryOf(s)).toMatchObject({ recrawlHours: null, status: 'done' })
  })

  test('a page without venues: the content hash decides (no tracker call)', async () => {
    const body = { value: 'listing v1' }
    const { tracker, calls } = scriptedTracker([])
    const s = build(pageSource(body), { changes: tracker })
    await s.crawl()
    s.advance(720 * HOUR)
    await s.crawl() // same bytes
    expect(await entryOf(s)).toMatchObject({ recrawlHours: 1080 })
    s.advance(1080 * HOUR)
    body.value = 'listing v2'
    await s.crawl() // new bytes
    expect(await entryOf(s)).toMatchObject({ recrawlHours: 540, changeCount: 1 })
    expect(calls).toHaveLength(0)
  })

  test('without a tracker, new bytes on a venue page count as a change', async () => {
    const body = { value: 'San A v1' }
    const s = build(pageSource(body))
    await s.crawl()
    s.advance(720 * HOUR)
    body.value = 'San A v2'
    await s.crawl()
    expect(await entryOf(s)).toMatchObject({ recrawlHours: 360, changeCount: 1 })
  })

  test('with a tracker, new bytes without a tracked change are "unchanged"', async () => {
    const body = { value: 'San A v1' }
    const { tracker } = scriptedTracker([{ firstSeen: 1 }, { compared: 1 }])
    const s = build(pageSource(body), { changes: tracker })
    await s.crawl()
    s.advance(720 * HOUR)
    body.value = 'San A v1 with a new banner'
    await s.crawl()
    expect(await entryOf(s)).toMatchObject({ recrawlHours: 1080, changeCount: 0 })
  })

  test('bounds come from recrawlBounds per fetching source', async () => {
    const body = { value: 'listing' }
    const seen: string[] = []
    const s = build(pageSource(body), {
      recrawlBounds: (id) => {
        seen.push(id)
        return recrawlBounds(30, { recrawlMaxHours: 800 })
      },
    })
    await s.crawl()
    s.advance(720 * HOUR)
    await s.crawl()
    expect(await entryOf(s)).toMatchObject({ recrawlHours: 800 })
    expect(seen).toContain('scripted')
  })
})

describe('units (crawl cells)', () => {
  /** Discovery returns the document itself (like Overpass): one per run. */
  function unitSource(body: { value: string }) {
    const adapter: SourceAdapter = {
      id: 'unitsrc',
      kind: 'osm',
      granularity: 'area',
      availability: () => ({ enabled: true }),
      discover: async (ctx) => ({
        refs: [],
        documents: [textDoc(`area:${ctx.area.id}`, body.value, ctx.now().toISOString())],
      }),
      fetch: async () => {
        throw new CrawlError('not_found', false)
      },
      map: () => null,
    }
    return adapter
  }
  const cellOf = (s: ReturnType<typeof build>) => s.cells.get(area.id, 'unitsrc', 'area')

  test('a unit adapts from its documents: baseline, then changed / unchanged per run', async () => {
    const body = { value: 'San A' }
    const { tracker, calls } = scriptedTracker([
      { firstSeen: 1 },
      { compared: 1, events: 1, byKind: { closure_hint: 1 } },
      { compared: 1 },
    ])
    const s = build(unitSource(body), { changes: tracker })
    await s.crawl()
    expect(calls[0]).toMatchObject({ unitKey: 'area', frontierId: null })
    expect(await cellOf(s)).toMatchObject({ recrawlHours: null, status: 'done' })

    s.advance(720 * HOUR)
    await s.crawl()
    let c = (await cellOf(s))!
    expect(c).toMatchObject({ recrawlHours: 360, changeCount: 1, status: 'done' })
    expect(Date.parse(c.dueAt!) - Date.parse(c.finishedAt!)).toBe(360 * HOUR)

    s.advance(360 * HOUR)
    await s.crawl()
    c = (await cellOf(s))!
    expect(c).toMatchObject({ recrawlHours: 540, unchangedStreak: 1, changeCount: 1 })
    expect(Date.parse(c.dueAt!) - Date.parse(c.finishedAt!)).toBe(540 * HOUR)
  })

  test('a unit that is not due is not crawled; force crawls it and adapts', async () => {
    const body = { value: 'San A' }
    const { tracker } = scriptedTracker([{ firstSeen: 1 }, { compared: 1, events: 1 }])
    const s = build(unitSource(body), { changes: tracker })
    await s.crawl()
    const run = await s.crawl()
    expect(run.reasons.units_not_due).toBe(1)
    await s.crawl(true)
    expect(await cellOf(s)).toMatchObject({ recrawlHours: 360 })
  })

  test('without a tracker a unit cannot tell a change: it backs off', async () => {
    const body = { value: 'San A' }
    const s = build(unitSource(body))
    await s.crawl()
    body.value = 'San A, new price'
    await s.crawl(true)
    expect(await cellOf(s)).toMatchObject({ recrawlHours: 1080 })
  })
})
