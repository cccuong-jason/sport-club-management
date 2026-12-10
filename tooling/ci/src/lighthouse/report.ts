import type { MetricKey } from './config'
import type { Evaluation, MetricResult, Verdict } from './ratchet'

/* Markdown for the job summary: one table per run, problems listed first. */

const LABEL: Record<MetricKey, string> = {
  lcpMs: 'LCP',
  tbtMs: 'TBT (INP proxy)',
  cls: 'CLS',
  jsKb: 'JS transferred',
}

const VERDICT: Record<Verdict, string> = {
  ok: 'ok',
  debt: 'over budget, not worse (debt)',
  regressed: '**REGRESSED**',
  unbaselined: 'over budget, no baseline yet',
}

export function formatValue(key: MetricKey, v: number | null): string {
  if (v === null) return '-'
  switch (key) {
    case 'lcpMs':
    case 'tbtMs':
      return `${Math.round(v)} ms`
    case 'cls':
      return v.toFixed(3)
    case 'jsKb':
      return `${v.toFixed(1)} KB`
  }
}

function status(m: MetricResult): string {
  const base = VERDICT[m.verdict]
  return m.improved ? `${base}; better than baseline, lower it` : base
}

export function renderReport(e: Evaluation, opts: { runs: number }): string {
  const lines: string[] = []
  lines.push(`### Lighthouse, mobile lab (median of ${opts.runs} runs)`)
  lines.push('')
  const failedPages = e.pages.filter((p) => p.runs === 0)
  const regressed = e.pages.flatMap((p) =>
    p.metrics.filter((m) => m.verdict === 'regressed').map((m) => `${p.id} ${LABEL[m.key]}`),
  )
  if (e.failed) {
    lines.push(
      `**Failed:** ${[...regressed, ...failedPages.map((p) => `${p.id} (${p.errors.join(', ')})`)].join('; ')}`,
    )
  } else {
    lines.push('Passed: no metric regressed past its baseline tolerance.')
  }
  if (e.unmatched.length)
    lines.push('', `Ignored results for unconfigured URLs: ${e.unmatched.join(', ')}`)
  lines.push('')
  lines.push('| Page | Metric | Value | Budget | Baseline | Limit | Status |')
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | --- |')
  for (const p of e.pages) {
    const name = `${p.id} (${p.kind}, \`${p.path}\`${p.score === null ? '' : `, score ${p.score}`})`
    if (p.metrics.length === 0) {
      lines.push(`| ${name} | - | - | - | - | - | no usable run: ${p.errors.join(', ')} |`)
      continue
    }
    for (const m of p.metrics) {
      lines.push(
        `| ${name} | ${LABEL[m.key]} | ${formatValue(m.key, m.value)} | ${formatValue(m.key, m.budget)} | ${formatValue(m.key, m.baseline)} | ${formatValue(m.key, m.limit)} | ${status(m)} |`,
      )
    }
    if (p.errors.length) {
      lines.push(`| ${name} | runs dropped | ${p.errors.length} | | | | ${p.errors.join(', ')} |`)
    }
  }
  lines.push('')
  lines.push(
    'Budgets: DESIGN.md section 7 (LCP 2.0 s, CLS 0.05, TBT as the lab proxy for INP) and the JS ceilings and debt in `apps/web/bundle-budgets.json` / `bundle-baseline.json`. Over budget fails only past the baseline plus tolerance (`tooling/lighthouse/config.json`).',
  )
  return `${lines.join('\n')}\n`
}
