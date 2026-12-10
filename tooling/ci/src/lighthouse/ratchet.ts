import {
  METRICS,
  pageBudgets,
  slack,
  type BundleBaseline,
  type BundleBudgets,
  type LighthouseBaseline,
  type LighthouseConfig,
  type MetricKey,
  type PageBudgets,
} from './config'
import { medianMetrics, pathOf, type RunMetrics, type RunReading } from './metrics'

/*
 * The ratchet (ADR 0042). A metric within its budget passes. Over budget, it passes as known
 * debt while it stays within the noise tolerance of the stored baseline, and fails only when
 * it regressed past that. A page with no baseline is reported, never failed, until a baseline
 * is recorded. Baselines only move down (`updateBaseline`), like apps/web/bundle-baseline.json.
 */

export type Verdict = 'ok' | 'debt' | 'regressed' | 'unbaselined'

export type MetricResult = {
  key: MetricKey
  value: number
  budget: number
  baseline: number | null
  /** baseline + slack: the most this metric may reach while over budget. */
  limit: number | null
  verdict: Verdict
  /** Clearly better than the baseline: the baseline can be lowered. */
  improved: boolean
}

export type PageResult = {
  id: string
  path: string
  kind: PageBudgets['kind']
  runs: number
  score: number | null
  metrics: MetricResult[]
  errors: string[]
}

export type Evaluation = {
  pages: PageResult[]
  /** Readings that match no configured page (a stale results directory, a typo). */
  unmatched: string[]
  failed: boolean
}

export type BudgetSources = { bundle: BundleBudgets; debt: BundleBaseline }

/** Groups readings by configured page; failed and redirected runs become errors. */
export function groupRuns(
  readings: RunReading[],
  config: LighthouseConfig,
): { byPage: Map<string, { runs: RunMetrics[]; errors: string[] }>; unmatched: string[] } {
  const byPath = new Map(config.pages.map((p) => [p.path, p.id]))
  const byPage = new Map(
    config.pages.map((p) => [p.id, { runs: [] as RunMetrics[], errors: [] as string[] }]),
  )
  const unmatched: string[] = []
  for (const r of readings) {
    const id = byPath.get(pathOf(r.requestedUrl))
    if (id === undefined) {
      unmatched.push(r.requestedUrl || '(no url)')
      continue
    }
    const slot = byPage.get(id)!
    if (!r.ok) {
      slot.errors.push(r.error)
      continue
    }
    const finalPath = pathOf(r.finalUrl)
    if (finalPath !== pathOf(r.requestedUrl)) {
      // A signed-in page that lands on /sign-in measured the wrong page.
      slot.errors.push(`redirected_to:${finalPath}`)
      continue
    }
    slot.runs.push(r.metrics)
  }
  return { byPage, unmatched }
}

export function judge(
  key: MetricKey,
  value: number,
  budget: number,
  baseline: number | null,
  config: LighthouseConfig,
): MetricResult {
  const t = config.tolerance[key]
  const limit = baseline === null ? null : baseline + slack(t, baseline)
  const improved = baseline !== null && value < baseline - slack(t, baseline)
  let verdict: Verdict
  if (value <= budget) verdict = 'ok'
  else if (limit === null) verdict = 'unbaselined'
  else if (value <= limit) verdict = 'debt'
  else verdict = 'regressed'
  return { key, value, budget, baseline, limit, verdict, improved }
}

export function evaluate(
  readings: RunReading[],
  config: LighthouseConfig,
  baseline: LighthouseBaseline,
  sources: BudgetSources,
): Evaluation {
  const { byPage, unmatched } = groupRuns(readings, config)
  const pages: PageResult[] = config.pages.map((page) => {
    const { runs, errors } = byPage.get(page.id)!
    const budgets = pageBudgets(page, config, sources.bundle, sources.debt)
    const base = baseline.pages[page.id] ?? {}
    if (runs.length === 0) {
      return {
        id: page.id,
        path: page.path,
        kind: budgets.kind,
        runs: 0,
        score: null,
        metrics: [],
        errors: errors.length ? errors : ['no_runs'],
      }
    }
    const m = medianMetrics(runs)
    return {
      id: page.id,
      path: page.path,
      kind: budgets.kind,
      runs: runs.length,
      score: m.score,
      metrics: METRICS.map((k) => judge(k, m[k], budgets[k], base[k] ?? null, config)),
      errors,
    }
  })
  const failed = pages.some((p) => p.runs === 0 || p.metrics.some((m) => m.verdict === 'regressed'))
  return { pages, unmatched, failed }
}

/**
 * The next baseline from an evaluation: every metric of every measured page, never higher
 * than the stored value unless `reset` (an owner-approved raise, stated in the PR). Pages
 * that left the config are dropped.
 */
export function updateBaseline(
  old: LighthouseBaseline,
  evaluation: Evaluation,
  opts: { reset?: boolean } = {},
): LighthouseBaseline {
  const pages: LighthouseBaseline['pages'] = {}
  for (const p of evaluation.pages) {
    const prev = old.pages[p.id] ?? {}
    if (p.metrics.length === 0) {
      if (old.pages[p.id]) pages[p.id] = { ...prev }
      continue
    }
    const next: LighthouseBaseline['pages'][string] = {}
    for (const m of p.metrics) {
      const before = prev[m.key]
      next[m.key] = opts.reset || before === undefined ? m.value : Math.min(before, m.value)
    }
    pages[p.id] = next
  }
  return { pages }
}
