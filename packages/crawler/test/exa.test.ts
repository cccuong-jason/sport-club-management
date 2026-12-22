import { describe, expect, test } from 'vitest'
import { findArea, loadAreas, localityUnits } from '../src/area'
import { memoryApiMeter, type ApiCaps } from '../src/meter'
import { planSource } from '../src/plan'
import { loadRegistryConfig, type SourceDefinition } from '../src/registry'
import { exaAdapter, exaCostMicros, exaQueries } from '../src/search/exa'
import { buildSources } from '../src/sources'
import { fakeFetch, json } from './helpers'
import { setup } from './pipeline-harness'

const KEY = 'exa-test-not-a-real-key'
const areas = loadAreas()
const d7 = findArea(areas, 'hcmc-district-7')!
const hcm = findArea(areas, 'ho-chi-minh-city')!
const SPORTS = 8
const registry = loadRegistryConfig().sources
const unit = localityUnits(d7)[0]!

const filler = 'The courts are open to walk-in players and clubs all week long. '.repeat(4)
const BADMINTON = {
  title: 'San cau long Omicron - Quan 7',
  url: 'https://omicron.example.vn/san-cau-long?utm_source=exa',
  publishedDate: '2026-10-01T00:00:00.000Z',
  text: `San cau long Omicron\nDia chi: 12 Nguyen Van Linh, Quan 7, TP HCM\nDien thoai: 0903 111 222\nCum 6 san cau long\n5h-17h: 80k/h\n${filler}`,
  highlights: ['6 san cau long'],
}
const answer = (results: object[], total: number | null = 0.007) =>
  json({ requestId: 'r', results, ...(total === null ? {} : { costDollars: { total } }) })

type Web = { exa?: (body: Record<string, unknown>, n: number) => Response; robots?: string }
const web = ({ exa, robots }: Web = {}) => {
  let n = 0
  return fakeFetch((url, init) => {
    const u = new URL(url)
    if (u.hostname === 'api.exa.ai') {
      return (exa ?? (() => answer([BADMINTON])))(JSON.parse(String(init!.body)) as never, n++)
    }
    if (u.pathname === '/robots.txt') {
      return robots
        ? new Response(robots, { headers: { 'content-type': 'text/plain' } })
        : new Response('', { status: 404 })
    }
    return new Response('', { status: 404 })
  })
}
const calls = (f: ReturnType<typeof web>) => f.calls.filter((c) => c.url.includes('api.exa.ai'))

const start = (
  f: ReturnType<typeof web>,
  caps: ApiCaps = { maxRequestsPerRun: 200, dailyCostMicros: 2_000_000 },
  rows: SourceDefinition[] = registry,
) => {
  const meter = memoryApiMeter(caps)
  const s = setup({ fetch: f, areas, registry: rows, route: true, exa: { apiKey: KEY, meter } })
  const run = (over = {}) =>
    s.pipeline.startRun({
      areaId: 'hcmc-district-7',
      source: 'exa',
      trigger: 'cli',
      dryRun: false,
      ...over,
    })
  return { ...s, meter, start: run }
}

describe('queries and prices', () => {
  test('a province asks every sport in both languages, a smaller place once per sport', () => {
    const units = localityUnits(hcm)
    const sports = registry.length ? (['badminton', 'futsal'] as const) : []
    const wide = exaQueries(units[0]!, hcm, null, sports)
    expect(wide.map((q) => `${q.language}:${q.sport}`)).toEqual([
      'vi:badminton',
      'vi:futsal',
      'vi:badminton',
      'vi:futsal',
      'en:badminton',
      'en:futsal',
    ])
    expect(wide.every((q) => q.query.includes(hcm.name) && !/[{}]/.test(q.query))).toBe(true)
    const small = exaQueries(units[3]!, hcm, null, sports)
    expect(small).toHaveLength(2)
    expect(small[0]!.query).toContain(units[3]!.kind === 'locality' ? units[3].locality : '?')
  })

  test('the estimate is the published price', () => {
    expect(exaCostMicros(10)).toBe(7_000)
    expect(exaCostMicros(25)).toBe(22_000)
  })

  test('the plan needs no key, makes no call and marks what the caps leave out', () => {
    const sources = buildSources({
      googlePlacesApiKey: undefined,
      webPage: { respectRobots: true, robotsAgent: 'x', maxImagesPerPage: 0, maxImageBytes: 1 },
      registry,
      env: {},
    })
    expect(sources.exa!.availability()).toEqual({ enabled: false, code: 'source_not_configured' })
    const p = planSource(sources.exa!, areas, 'hcmc-district-7', {
      maxRequests: 10,
      maxCostMicros: 2_000_000,
    })
    expect(p).toMatchObject({
      units: 1,
      requests: 3 * SPORTS,
      costMicros: 3 * SPORTS * 7_000,
      capped: { requests: 10, costMicros: 70_000 },
    })
    expect(p.queries.filter((q) => q.withinCaps)).toHaveLength(10)
    const poor = planSource(sources.exa!, areas, 'hcmc-district-7', {
      maxRequests: 200,
      maxCostMicros: 20_000,
    })
    expect(poor.capped).toEqual({ requests: 2, costMicros: 14_000 })
    expect(() =>
      planSource(sources.osm!, areas, 'hcmc-district-7', { maxRequests: 1, maxCostMicros: 1 }),
    ).toThrow('plan_not_supported')
  })
})

describe('an Exa run', () => {
  test('sends the documented request; the page becomes a stored snapshot and one candidate', async () => {
    const f = web()
    const s = start(f)
    const run = await s.start()
    await s.drain()
    const r = s.run(run.id)
    expect(r.status).toBe('succeeded')
    expect(calls(f)).toHaveLength(3 * SPORTS)
    const { init } = calls(f)[0]!
    expect(init!.method).toBe('POST')
    expect(new Headers(init!.headers).get('x-api-key')).toBe(KEY)
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      type: 'auto',
      numResults: 10,
      userLocation: 'VN',
      contents: { text: { maxCharacters: 12_000 }, highlights: true },
    })
    // Refused sites and sites with their own parser are not paid for.
    expect(body.excludeDomains).toEqual(
      expect.arrayContaining(['facebook.com', 'lool.vn', 'zidosport.com']),
    )
    // Found by every query, read once, never fetched live.
    expect(
      f.calls.filter((c) => c.url.includes('omicron') && !c.url.endsWith('robots.txt')),
    ).toEqual([])
    const got = (
      s.sink as unknown as {
        received: {
          source: string
          observations: {
            field: string
            value: unknown
            evidenceKey?: string
            origin?: string
            observedAt?: string
          }[]
        }[]
      }
    ).received
    expect(got).toHaveLength(1)
    const obs = got[0]!.observations
    expect(obs.every((o) => o.evidenceKey?.startsWith('crawl/web-page/'))).toBe(true)
    expect(obs.every((o) => o.origin === 'exa')).toBe(true)
    expect(obs.every((o) => o.observedAt === '2026-10-01T00:00:00.000Z')).toBe(true)
    expect(obs.filter((o) => o.field === 'sport').map((o) => o.value)).toEqual([
      { sport: 'badminton', attr: 'offered', value: true },
      { sport: 'badminton', attr: 'courts', value: 6 },
    ])
    const [entry] = [...s.frontier.entries.values()]
    expect(entry).toMatchObject({ sourceId: 'web_page', originSourceId: 'exa', status: 'done' })
    expect(s.meter.costMicros).toBe(3 * SPORTS * 7_000)
    expect(JSON.stringify([s.events, r])).not.toContain(KEY)
  })

  test('drops off-topic, foreign and refused pages; a teaser is fetched live instead', async () => {
    const f = web({
      robots: 'User-agent: *\nDisallow: /private',
      exa: (_b, n) =>
        answer(
          n > 0
            ? []
            : [
                { title: 'Hotel Zeta', url: 'https://zeta.example.vn/', text: filler },
                {
                  title: 'Badminton club Leeds',
                  url: 'https://leeds.example.co.uk/',
                  text: `badminton ${filler}`,
                },
                { ...BADMINTON, url: 'https://omicron.example.vn/private/a' },
                { ...BADMINTON, url: 'https://www.lool.vn/venues/a' },
                { title: 'San tennis Mu', url: 'https://mu.example.vn/tennis', text: 'short' },
              ],
        ),
    })
    const s = start(f)
    const run = await s.start()
    await s.drain()
    expect(s.run(run.id).reasons).toMatchObject({
      irrelevant_result: 1,
      outside_vietnam: 1,
      robots_disallowed: 1,
      blocked_host: 1,
    })
    expect(f.calls.filter((c) => c.url === 'https://mu.example.vn/tennis')).toHaveLength(1)
  })

  test('the request cap stops the run; the next one goes on at the query it stopped at', async () => {
    const f = web()
    const s = start(f, { maxRequestsPerRun: 5, dailyCostMicros: 2_000_000 })
    const run = await s.start()
    await s.drain()
    expect(s.run(run.id)).toMatchObject({ status: 'stopped', stopReason: 'budget_requests' })
    expect(calls(f)).toHaveLength(5)
    s.advance(24 * 3_600_000)
    await s.start()
    await s.drain()
    expect(calls(f)).toHaveLength(10)
    const queries = calls(f).map(
      (c) => (JSON.parse(String(c.init!.body)) as { query: string }).query,
    )
    expect(new Set(queries).size).toBe(10)
  })

  test('the daily cap is checked against the worst case before a call', async () => {
    const f = web()
    const s = start(f, { maxRequestsPerRun: 200, dailyCostMicros: 20_000 })
    const run = await s.start()
    await s.drain()
    expect(s.run(run.id)).toMatchObject({ status: 'stopped', stopReason: 'budget_cost' })
    expect(calls(f)).toHaveLength(2)
  })

  test('settles to the reported cost; keeps the estimate when none is reported', async () => {
    const f = web({ exa: (_b, n) => answer([], n === 0 ? 0.012 : n === 1 ? null : 0) })
    const s = start(f)
    await s.start()
    await s.drain()
    expect(s.meter.costMicros).toBe(12_000 + 7_000)
  })

  test('a refused key costs nothing and is not retried; a timeout keeps its estimate', async () => {
    const denied = web({ exa: () => new Response('{"error":"bad key"}', { status: 401 }) })
    const a = start(denied)
    const run = await a.start()
    await a.drain()
    expect(a.run(run.id)).toMatchObject({ status: 'failed', stopReason: 'upstream_denied' })
    expect(calls(denied)).toHaveLength(1)
    expect(a.meter.costMicros).toBe(0)

    const slow = fakeFetch((url) => {
      if (url.includes('api.exa.ai')) throw Object.assign(new Error('t'), { name: 'TimeoutError' })
      return new Response('', { status: 404 })
    })
    const b = start(slow)
    await b.start()
    await b.drain()
    expect(b.meter.costMicros).toBe(7_000 * slow.calls.length)
  })

  test('a dry run is refused before anything is sent, by the pipeline and the adapter', async () => {
    const f = web()
    const s = start(f)
    await expect(s.start({ dryRun: true })).rejects.toMatchObject({ code: 'dry_run_plan_only' })
    const adapter = exaAdapter(
      registry.find((d) => d.id === 'exa')!,
      {
        apiKey: KEY,
        meter: memoryApiMeter({ maxRequestsPerRun: 9, dailyCostMicros: 9e6 }),
        respectRobots: true,
        robotsAgent: 'x',
        excludeHosts: [],
      },
    )
    await expect(
      adapter.discover({
        area: d7,
        province: hcm,
        unit,
        cell: null,
        dryRun: true,
        runId: 'r',
        keywords: [],
        now: s.now,
        http: () => Promise.reject(new Error('called')),
      }),
    ).rejects.toMatchObject({ code: 'dry_run_plan_only' })
    expect(f.calls).toHaveLength(0)
  })

  test('without a key, or without a meter, the source is not configured', async () => {
    const f = web()
    for (const exa of [
      undefined,
      { apiKey: KEY, meter: null },
      { apiKey: undefined, meter: memoryApiMeter({ maxRequestsPerRun: 1, dailyCostMicros: 1 }) },
    ]) {
      const s = setup({ fetch: f, areas, registry, route: true, exa })
      await expect(
        s.pipeline.startRun({
          areaId: 'hcmc-district-7',
          source: 'exa',
          trigger: 'cli',
          dryRun: false,
        }),
      ).rejects.toMatchObject({ code: 'source_not_configured' })
    }
    expect(f.calls).toHaveLength(0)
  })
})
