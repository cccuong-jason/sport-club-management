import fc from 'fast-check'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cookiePair, rcFor, signInUrl, TEST_SESSION_COOKIE } from '../src/lighthouse/collect'
import {
  BundleBaseline,
  BundleBudgets,
  LighthouseBaseline,
  LighthouseConfig,
  METRICS,
  pageBudgets,
  slack,
  type MetricKey,
} from '../src/lighthouse/config'
import {
  median,
  medianMetrics,
  pathOf,
  readRun,
  scriptBytes,
  type RunMetrics,
  type RunReading,
} from '../src/lighthouse/metrics'
import {
  evaluate,
  groupRuns,
  judge,
  updateBaseline,
  type Evaluation,
} from '../src/lighthouse/ratchet'
import { formatValue, renderReport } from '../src/lighthouse/report'

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url)
const readJson = (p: string): unknown => JSON.parse(readFileSync(repo(p), 'utf8'))

const config = LighthouseConfig.parse({
  runs: 3,
  budgets: { lcpMs: 2000, tbtMs: 200, cls: 0.05 },
  tolerance: {
    lcpMs: { abs: 250, rel: 0.1 },
    tbtMs: { abs: 50, rel: 0.25 },
    cls: { abs: 0.02, rel: 0 },
    jsKb: { abs: 2, rel: 0.01 },
  },
  pages: [
    { id: 'landing', path: '/vi', route: '/[locale]' },
    {
      id: 'dashboard',
      path: '/vi/dashboard',
      route: '/[locale]/(main)/dashboard',
      auth: 'e2e_admin',
    },
    { id: 'events', path: '/vi/events', route: '/[locale]/(main)/events', auth: 'e2e_member' },
  ],
})
const bundle = BundleBudgets.parse({ publicKb: 120, appKb: 240, publicRoutes: ['/[locale]'] })
const debt = BundleBaseline.parse({
  routes: { '/[locale]': 150, '/[locale]/(main)/dashboard': 243 },
})
const sources = { bundle, debt }

/** A minimal LHR with the audits the reader uses. */
function lhr(
  url: string,
  m: { lcp?: number; tbt?: number; cls?: number; js?: number; score?: number | null },
  extra: Record<string, unknown> = {},
) {
  return {
    requestedUrl: url,
    finalDisplayedUrl: url,
    audits: {
      'largest-contentful-paint': { numericValue: m.lcp ?? 1500 },
      'total-blocking-time': { numericValue: m.tbt ?? 100 },
      'cumulative-layout-shift': { numericValue: m.cls ?? 0.01 },
      'resource-summary': {
        details: {
          items: [
            { resourceType: 'total', transferSize: 999_999 },
            { resourceType: 'script', transferSize: (m.js ?? 100) * 1024 },
          ],
        },
      },
    },
    categories: { performance: { score: m.score === undefined ? 0.9 : m.score } },
    ...extra,
  }
}

const ok = (url: string, metrics: Partial<RunMetrics> = {}): RunReading => ({
  ok: true,
  requestedUrl: url,
  finalUrl: url,
  metrics: { lcpMs: 1500, tbtMs: 100, cls: 0.01, jsKb: 100, score: 90, ...metrics },
})

describe('config', () => {
  it('rejects duplicate ids and paths, bad ids and relative paths', () => {
    const base = { ...config, pages: [config.pages[0], { ...config.pages[0] }] }
    const r = LighthouseConfig.safeParse(base)
    expect(r.success).toBe(false)
    expect(r.error?.issues.map((i) => i.message)).toEqual([
      'duplicate id:landing',
      'duplicate path:/vi',
    ])
    expect(
      LighthouseConfig.safeParse({ ...config, pages: [{ id: 'Bad Id', path: '/x', route: '/x' }] })
        .success,
    ).toBe(false)
    expect(
      LighthouseConfig.safeParse({ ...config, pages: [{ id: 'x', path: 'x', route: '/x' }] })
        .success,
    ).toBe(false)
    expect(LighthouseConfig.safeParse({ ...config, pages: [] }).success).toBe(false)
  })

  it('defaults auth to null', () => {
    expect(config.pages[0].auth).toBeNull()
  })

  it('takes JS budgets from the bundle debt first, then the public or app ceiling', () => {
    expect(pageBudgets(config.pages[0], config, bundle, debt)).toEqual({
      kind: 'public',
      lcpMs: 2000,
      tbtMs: 200,
      cls: 0.05,
      jsKb: 150,
    })
    expect(pageBudgets(config.pages[1], config, bundle, debt).jsKb).toBe(243)
    expect(pageBudgets(config.pages[2], config, bundle, debt)).toMatchObject({
      kind: 'app',
      jsKb: 240,
    })
    const venue = { id: 'venue', path: '/vi/san/x', route: '/[locale]/san/[slug]', auth: null }
    const withVenue = { ...bundle, publicRoutes: [...bundle.publicRoutes, venue.route] }
    expect(pageBudgets(venue, config, withVenue, debt)).toMatchObject({ kind: 'public', jsKb: 120 })
  })

  it('slack is the larger of absolute and relative tolerance', () => {
    expect(slack({ abs: 250, rel: 0.1 }, 1000)).toBe(250)
    expect(slack({ abs: 250, rel: 0.1 }, 4000)).toBe(400)
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e4, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        (abs, rel, base) => {
          const s = slack({ abs, rel }, base)
          return s >= abs && s >= rel * base
        },
      ),
    )
  })
})

describe('readRun', () => {
  it('reads metrics, rounding to their units', () => {
    const r = readRun(
      lhr('http://h/vi', { lcp: 1234.6, tbt: 55.4, cls: 0.01234, js: 150.04, score: 0.876 }),
    )
    expect(r).toEqual({
      ok: true,
      requestedUrl: 'http://h/vi',
      finalUrl: 'http://h/vi',
      metrics: { lcpMs: 1235, tbtMs: 55, cls: 0.012, jsKb: 150, score: 88 },
    })
  })

  it('falls back to finalUrl, then to the requested URL', () => {
    const a = lhr('http://h/vi', {})
    const { finalDisplayedUrl: _drop, ...noDisplayed } = a
    expect(readRun({ ...noDisplayed, finalUrl: 'http://h/other' })).toMatchObject({
      finalUrl: 'http://h/other',
    })
    expect(readRun(noDisplayed)).toMatchObject({ finalUrl: 'http://h/vi' })
  })

  it('keeps a null score', () => {
    expect(readRun(lhr('http://h/vi', { score: null }))).toMatchObject({ metrics: { score: null } })
    expect(readRun({ ...lhr('http://h/vi', {}), categories: undefined })).toMatchObject({
      metrics: { score: null },
    })
  })

  it('reports runtime errors, invalid input and missing metrics', () => {
    expect(readRun(lhr('http://h/vi', {}, { runtimeError: { code: 'NO_FCP' } }))).toEqual({
      ok: false,
      requestedUrl: 'http://h/vi',
      error: 'lighthouse_NO_FCP',
    })
    expect(readRun(null)).toEqual({ ok: false, requestedUrl: '', error: 'lhr_invalid' })
    expect(readRun([])).toEqual({ ok: false, requestedUrl: '', error: 'lhr_invalid' })
    expect(readRun({ requestedUrl: 5, audits: {} })).toEqual({
      ok: false,
      requestedUrl: '',
      error: 'metrics_missing',
    })
    const noLcp = lhr('http://h/vi', {})
    noLcp.audits['largest-contentful-paint'] = { numericValue: Number.NaN }
    expect(readRun(noLcp)).toMatchObject({ ok: false, error: 'metrics_missing' })
    const noAudits = { ...lhr('http://h/vi', {}), audits: 'x' }
    expect(readRun(noAudits)).toMatchObject({ ok: false, error: 'metrics_missing' })
  })
})

describe('scriptBytes', () => {
  it('prefers the resource summary', () => {
    expect(
      scriptBytes({
        'resource-summary': { details: { items: [{ resourceType: 'script', transferSize: 10 }] } },
      }),
    ).toBe(10)
  })

  it('sums Script requests when the summary has no script row or no size', () => {
    const requests = {
      details: {
        items: [
          { resourceType: 'Script', transferSize: 100 },
          { resourceType: 'Script', transferSize: 'x' },
          { resourceType: 'Stylesheet', transferSize: 50 },
          { resourceType: 'Script', transferSize: 23 },
          'garbage',
        ],
      },
    }
    expect(scriptBytes({ 'network-requests': requests })).toBe(123)
    expect(
      scriptBytes({
        'resource-summary': { details: { items: [{ resourceType: 'script' }] } },
        'network-requests': requests,
      }),
    ).toBe(123)
  })

  it('returns null without either audit', () => {
    expect(scriptBytes({})).toBeNull()
    expect(scriptBytes({ 'resource-summary': { details: {} } })).toBeNull()
    expect(scriptBytes({ 'resource-summary': 3 })).toBeNull()
  })
})

describe('median', () => {
  it('handles odd and even lengths and refuses empty input', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(() => median([])).toThrow('median_of_empty')
  })

  it('lies between min and max and ignores order', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1e6, max: 1e6 }), { minLength: 1, maxLength: 15 }),
        (xs) => {
          const m = median(xs)
          const shuffled = [...xs].reverse()
          return m >= Math.min(...xs) && m <= Math.max(...xs) && median(shuffled) === m
        },
      ),
    )
  })

  it('takes each metric independently and the median score of runs that have one', () => {
    const runs: RunMetrics[] = [
      { lcpMs: 3000, tbtMs: 10, cls: 0.1, jsKb: 100, score: 50 },
      { lcpMs: 1000, tbtMs: 30, cls: 0.3, jsKb: 101, score: null },
      { lcpMs: 2000, tbtMs: 20, cls: 0.2, jsKb: 99, score: 70 },
    ]
    expect(medianMetrics(runs)).toEqual({ lcpMs: 2000, tbtMs: 20, cls: 0.2, jsKb: 100, score: 60 })
    expect(medianMetrics(runs.map((r) => ({ ...r, score: null }))).score).toBeNull()
  })
})

describe('pathOf', () => {
  it.each([
    ['http://h/vi', '/vi'],
    ['http://h/vi/', '/vi'],
    ['http://h/', '/'],
    ['http://h/vi/dashboard?x=1#y', '/vi/dashboard'],
    ['not a url', ''],
  ])('%s -> %s', (url, path) => {
    expect(pathOf(url)).toBe(path)
  })
})

describe('groupRuns', () => {
  it('sorts runs by page and records errors, redirects and unknown URLs', () => {
    const { byPage, unmatched } = groupRuns(
      [
        ok('http://h/vi'),
        ok('http://h/vi/'),
        { ok: false, requestedUrl: 'http://h/vi', error: 'lighthouse_NO_FCP' },
        { ...ok('http://h/vi/dashboard'), finalUrl: 'http://h/vi/sign-in' } as RunReading,
        ok('http://h/elsewhere'),
        { ok: false, requestedUrl: '', error: 'lhr_invalid' },
      ],
      config,
    )
    const { metrics } = ok('http://h/vi') as Extract<RunReading, { ok: true }>
    expect(byPage.get('landing')).toEqual({
      runs: [metrics, metrics],
      errors: ['lighthouse_NO_FCP'],
    })
    expect(byPage.get('dashboard')).toEqual({ runs: [], errors: ['redirected_to:/vi/sign-in'] })
    expect(byPage.get('events')).toEqual({ runs: [], errors: [] })
    expect(unmatched).toEqual(['http://h/elsewhere', '(no url)'])
  })
})

describe('judge', () => {
  it('passes within budget even when worse than the baseline', () => {
    expect(judge('lcpMs', 1900, 2000, 1000, config)).toMatchObject({ verdict: 'ok', limit: 1250 })
  })
  it('calls over-budget values within tolerance debt, beyond it a regression', () => {
    expect(judge('lcpMs', 3300, 2000, 3000, config)).toMatchObject({ verdict: 'debt', limit: 3300 })
    expect(judge('lcpMs', 3301, 2000, 3000, config).verdict).toBe('regressed')
  })
  it('reports an over-budget value without a baseline, and flags clear improvements', () => {
    expect(judge('jsKb', 150, 120, null, config)).toMatchObject({
      verdict: 'unbaselined',
      limit: null,
      improved: false,
    })
    expect(judge('jsKb', 140, 120, 150, config)).toMatchObject({ verdict: 'debt', improved: true })
    expect(judge('jsKb', 149, 120, 150, config).improved).toBe(false)
  })

  it('never fails a value at or below its baseline (the ratchet only catches regressions)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<MetricKey>(...METRICS),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (key, baseline, budget, frac) => {
          const value = baseline * frac
          return judge(key, value, budget, baseline, config).verdict !== 'regressed'
        },
      ),
    )
  })

  it('a regression always exceeds both the budget and the baseline plus slack', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<MetricKey>(...METRICS),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        fc.option(fc.double({ min: 0, max: 1e5, noNaN: true }), { nil: null }),
        (key, value, budget, baseline) => {
          const r = judge(key, value, budget, baseline, config)
          if (r.verdict !== 'regressed') return true
          return (
            value > budget &&
            baseline !== null &&
            value > baseline + slack(config.tolerance[key], baseline)
          )
        },
      ),
    )
  })
})

describe('evaluate', () => {
  const baseline = LighthouseBaseline.parse({
    pages: { landing: { lcpMs: 3000, tbtMs: 300, cls: 0.01, jsKb: 150 } },
  })

  it('passes known debt, fails a regression and a page with no usable run', () => {
    const e = evaluate(
      [
        ok('http://h/vi', { lcpMs: 3100, jsKb: 151 }),
        ok('http://h/vi', { lcpMs: 3200, jsKb: 151 }),
        ok('http://h/vi', { lcpMs: 3000, jsKb: 151 }),
        ok('http://h/vi/dashboard', { tbtMs: 500 }),
      ],
      config,
      baseline,
      sources,
    )
    const landing = e.pages[0]
    expect(landing).toMatchObject({ id: 'landing', kind: 'public', runs: 3, score: 90, errors: [] })
    expect(landing.metrics.map((m) => [m.key, m.verdict])).toEqual([
      ['lcpMs', 'debt'],
      ['tbtMs', 'ok'],
      ['cls', 'ok'],
      ['jsKb', 'debt'],
    ])
    expect(e.pages[1].metrics.find((m) => m.key === 'tbtMs')?.verdict).toBe('unbaselined')
    expect(e.pages[2]).toMatchObject({ id: 'events', runs: 0, errors: ['no_runs'], metrics: [] })
    expect(e.failed).toBe(true)
  })

  it('fails on a regression even when every page ran', () => {
    const e = evaluate(
      [ok('http://h/vi', { lcpMs: 4000 }), ok('http://h/vi/dashboard'), ok('http://h/vi/events')],
      config,
      baseline,
      sources,
    )
    expect(e.pages[0].metrics[0].verdict).toBe('regressed')
    expect(e.failed).toBe(true)
  })

  it('passes when nothing regressed', () => {
    const e = evaluate(
      [ok('http://h/vi'), ok('http://h/vi/dashboard'), ok('http://h/vi/events')],
      config,
      baseline,
      sources,
    )
    expect(e.failed).toBe(false)
  })

  it('keeps the errors of a page whose runs all failed', () => {
    const e = evaluate(
      [{ ok: false, requestedUrl: 'http://h/vi', error: 'lighthouse_NO_FCP' }],
      config,
      baseline,
      sources,
    )
    expect(e.pages[0].errors).toEqual(['lighthouse_NO_FCP'])
  })
})

describe('updateBaseline', () => {
  const evaluation = (values: Partial<Record<MetricKey, number>>, extraPages = false): Evaluation =>
    evaluate(
      [ok('http://h/vi', values), ...(extraPages ? [ok('http://h/vi/dashboard', values)] : [])],
      config,
      { pages: {} },
      sources,
    )

  it('records a new page and only ever lowers an existing one', () => {
    const first = updateBaseline({ pages: {} }, evaluation({ lcpMs: 3000 }, true))
    expect(first.pages.landing).toEqual({ lcpMs: 3000, tbtMs: 100, cls: 0.01, jsKb: 100 })
    expect(Object.keys(first.pages)).toEqual(['landing', 'dashboard'])
    const worse = updateBaseline(first, evaluation({ lcpMs: 3500 }))
    expect(worse.pages.landing.lcpMs).toBe(3000)
    const better = updateBaseline(first, evaluation({ lcpMs: 2500 }))
    expect(better.pages.landing.lcpMs).toBe(2500)
    // The dashboard did not run this time: its stored values stay.
    expect(better.pages.dashboard).toEqual(first.pages.dashboard)
  })

  it('raises only with reset, and drops pages that left the config', () => {
    const old = LighthouseBaseline.parse({
      pages: { landing: { lcpMs: 1000 }, gone: { lcpMs: 1 } },
    })
    expect(updateBaseline(old, evaluation({ lcpMs: 3500 }), { reset: true }).pages).toEqual({
      landing: { lcpMs: 3500, tbtMs: 100, cls: 0.01, jsKb: 100 },
    })
  })

  it('never raises a stored value without reset', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        (stored, measured) => {
          const next = updateBaseline(
            { pages: { landing: { lcpMs: stored } } },
            evaluation({ lcpMs: measured }),
          )
          return next.pages.landing.lcpMs === Math.min(stored, measured)
        },
      ),
    )
  })
})

describe('renderReport', () => {
  it('summarises a passing run with the budgets source', () => {
    const e = evaluate(
      [ok('http://h/vi'), ok('http://h/vi/dashboard'), ok('http://h/vi/events')],
      config,
      { pages: { landing: { lcpMs: 5000 } } },
      sources,
    )
    const md = renderReport(e, { runs: 3 })
    expect(md).toContain('median of 3 runs')
    expect(md).toContain('Passed: no metric regressed')
    expect(md).toContain(
      '| landing (public, `/vi`, score 90) | LCP | 1500 ms | 2000 ms | 5000 ms | 5500 ms | ok; better than baseline, lower it |',
    )
    expect(md).toContain('bundle-budgets.json')
  })

  it('lists failures, dropped runs, pages without runs and unmatched URLs', () => {
    const e = evaluate(
      [
        ok('http://h/vi', { lcpMs: 9000, score: null } as Partial<RunMetrics>),
        { ok: false, requestedUrl: 'http://h/vi', error: 'lighthouse_NO_FCP' },
        ok('http://h/vi/dashboard', { tbtMs: 500 }),
        ok('http://h/unknown'),
      ],
      config,
      { pages: { landing: { lcpMs: 3000 } } },
      sources,
    )
    const md = renderReport(e, { runs: 3 })
    expect(md).toContain('**Failed:** landing LCP; events (no_runs)')
    expect(md).toContain('**REGRESSED**')
    expect(md).toContain('| landing (public, `/vi`) | runs dropped | 1 | | | | lighthouse_NO_FCP |')
    expect(md).toContain(
      '| events (app, `/vi/events`) | - | - | - | - | - | no usable run: no_runs |',
    )
    expect(md).toContain('Ignored results for unconfigured URLs: http://h/unknown')
    expect(md).toContain('over budget, no baseline yet')
  })

  it.each([
    ['lcpMs', 1234.4, '1234 ms'],
    ['tbtMs', 12, '12 ms'],
    ['cls', 0.1, '0.100'],
    ['jsKb', 150, '150.0 KB'],
    ['cls', null, '-'],
  ] as const)('formats %s %s as %s', (key, v, text) => {
    expect(formatValue(key, v)).toBe(text)
  })
})

describe('collect planning', () => {
  it('picks the test session cookie out of Set-Cookie headers', () => {
    expect(
      cookiePair(
        ['other=1; Path=/', `${TEST_SESSION_COOKIE}=e2e_admin.abc; Path=/; HttpOnly`],
        TEST_SESSION_COOKIE,
      ),
    ).toBe(`${TEST_SESSION_COOKIE}=e2e_admin.abc`)
    expect(cookiePair([`${TEST_SESSION_COOKIE}=; Path=/`], TEST_SESSION_COOKIE)).toBeNull()
    expect(cookiePair(['=x', 'noequals'], TEST_SESSION_COOKIE)).toBeNull()
    expect(cookiePair([], TEST_SESSION_COOKIE)).toBeNull()
  })

  it('builds the sign-in URL for signed-in pages only', () => {
    expect(signInUrl('http://localhost:3100', config.pages[0])).toBeNull()
    expect(signInUrl('http://localhost:3100', config.pages[1])).toBe(
      'http://localhost:3100/api/test-auth?as=e2e_admin&next=%2Fvi%2Fdashboard',
    )
  })

  it('writes one LHCI config per page, with the cookie only where needed', () => {
    expect(rcFor(config.pages[0], config, 'http://localhost:3100', null)).toEqual({
      ci: { collect: { url: ['http://localhost:3100/vi'], numberOfRuns: 3, settings: {} } },
    })
    expect(rcFor(config.pages[1], config, 'http://localhost:3100/', 'c=1').ci.collect).toEqual({
      url: ['http://localhost:3100/vi/dashboard'],
      numberOfRuns: 3,
      settings: { extraHeaders: '{"Cookie":"c=1"}' },
    })
    expect(() => rcFor(config.pages[1], config, 'http://h', null)).toThrow(
      'sign_in_failed: dashboard',
    )
  })
})

describe('repository configuration', () => {
  const real = LighthouseConfig.parse(readJson('tooling/lighthouse/config.json'))
  const realBundle = BundleBudgets.parse(readJson('apps/web/bundle-budgets.json'))
  const realDebt = BundleBaseline.parse(readJson('apps/web/bundle-baseline.json'))
  const realBaseline = LighthouseBaseline.parse(readJson('tooling/lighthouse/baseline.json'))

  it('uses the DESIGN.md section 7 budgets', () => {
    expect(real.budgets).toEqual({ lcpMs: 2000, tbtMs: 200, cls: 0.05 })
  })

  it('measures the landing and at least one signed-in page', () => {
    expect(real.pages.some((p) => p.route === '/[locale]' && p.auth === null)).toBe(true)
    expect(real.pages.some((p) => p.auth !== null)).toBe(true)
  })

  it.each(LighthouseConfig.parse(readJson('tooling/lighthouse/config.json')).pages)(
    '$id maps to a real Next route',
    (page) => {
      expect(existsSync(repo(`apps/web/src/app${page.route}/page.tsx`))).toBe(true)
      expect(page.path.startsWith('/vi')).toBe(true)
    },
  )

  it('has baselines only for configured pages', () => {
    const ids = new Set(real.pages.map((p) => p.id))
    for (const id of Object.keys(realBaseline.pages)) expect(ids.has(id)).toBe(true)
    expect(pageBudgets(real.pages[0], real, realBundle, realDebt).kind).toBe('public')
  })
})
