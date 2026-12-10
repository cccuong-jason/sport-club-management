import type { MetricKey } from './config'

/*
 * Reads the numbers we gate on out of a Lighthouse result (LHR JSON). Lab metrics:
 * LCP, Total Blocking Time (the lab proxy for INP: a navigation has no interactions), CLS,
 * and the transferred JavaScript weight of the page load.
 */

export type RunMetrics = Record<MetricKey, number> & { score: number | null }

export type RunReading =
  | { ok: true; requestedUrl: string; finalUrl: string; metrics: RunMetrics }
  | { ok: false; requestedUrl: string; error: string }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function numeric(audits: Obj, id: string): number | null {
  const a = audits[id]
  if (!isObj(a)) return null
  const v = a.numericValue
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function items(audits: Obj, id: string): Obj[] | null {
  const a = audits[id]
  if (!isObj(a) || !isObj(a.details) || !Array.isArray(a.details.items)) return null
  return a.details.items.filter(isObj)
}

/** Transferred script bytes: the resource summary, else the network request list. */
export function scriptBytes(audits: Obj): number | null {
  const summary = items(audits, 'resource-summary')
  if (summary) {
    const row = summary.find((r) => r.resourceType === 'script')
    if (row && typeof row.transferSize === 'number') return row.transferSize
  }
  const requests = items(audits, 'network-requests')
  if (requests) {
    return requests
      .filter((r) => r.resourceType === 'Script')
      .reduce((sum, r) => sum + (typeof r.transferSize === 'number' ? r.transferSize : 0), 0)
  }
  return null
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

/** One LHR to metrics, or the reason it cannot be used. */
export function readRun(lhr: unknown): RunReading {
  if (!isObj(lhr)) return { ok: false, requestedUrl: '', error: 'lhr_invalid' }
  const requestedUrl = typeof lhr.requestedUrl === 'string' ? lhr.requestedUrl : ''
  if (isObj(lhr.runtimeError) && typeof lhr.runtimeError.code === 'string') {
    return { ok: false, requestedUrl, error: `lighthouse_${lhr.runtimeError.code}` }
  }
  const finalUrl =
    typeof lhr.finalDisplayedUrl === 'string'
      ? lhr.finalDisplayedUrl
      : typeof lhr.finalUrl === 'string'
        ? lhr.finalUrl
        : requestedUrl
  const audits = isObj(lhr.audits) ? lhr.audits : {}
  const lcp = numeric(audits, 'largest-contentful-paint')
  const tbt = numeric(audits, 'total-blocking-time')
  const cls = numeric(audits, 'cumulative-layout-shift')
  const js = scriptBytes(audits)
  if (lcp === null || tbt === null || cls === null || js === null) {
    return { ok: false, requestedUrl, error: 'metrics_missing' }
  }
  const perf = isObj(lhr.categories) ? lhr.categories.performance : undefined
  const score = isObj(perf) && typeof perf.score === 'number' ? perf.score : null
  return {
    ok: true,
    requestedUrl,
    finalUrl,
    metrics: {
      lcpMs: Math.round(lcp),
      tbtMs: Math.round(tbt),
      cls: round(cls, 3),
      jsKb: round(js / 1024, 1),
      score: score === null ? null : round(score * 100, 0),
    },
  }
}

/** Median of a non-empty list (mean of the middle two for even lengths). */
export function median(values: number[]): number {
  if (values.length === 0) throw new Error('median_of_empty')
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Per-metric medians of several runs of one page (each metric independently, as LHCI does). */
export function medianMetrics(runs: RunMetrics[]): RunMetrics {
  const pick = (k: MetricKey) => median(runs.map((r) => r[k]))
  const scores = runs.map((r) => r.score).filter((s): s is number => s !== null)
  return {
    lcpMs: Math.round(pick('lcpMs')),
    tbtMs: Math.round(pick('tbtMs')),
    cls: round(pick('cls'), 3),
    jsKb: round(pick('jsKb'), 1),
    score: scores.length ? Math.round(median(scores)) : null,
  }
}

/** The path of a URL, without a trailing slash (except the root). */
export function pathOf(url: string): string {
  try {
    const p = new URL(url).pathname
    return p.length > 1 ? p.replace(/\/+$/, '') : p
  } catch {
    return ''
  }
}
