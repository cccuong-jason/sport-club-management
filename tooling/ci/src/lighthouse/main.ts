import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { cookiePair, rcFor, signInUrl, TEST_SESSION_COOKIE } from './collect'
import {
  BundleBaseline,
  BundleBudgets,
  LighthouseBaseline,
  LighthouseConfig,
  type LighthousePage,
} from './config'
import { readRun } from './metrics'
import { evaluate, updateBaseline, type Evaluation } from './ratchet'
import { renderReport } from './report'

/*
 * pnpm --filter @scm/ci lighthouse <command>
 *   collect  --base <url> [--lhci <bin>]   run LHCI for every configured page into .lighthouseci/
 *   report   [--summary <file>]            judge the results; exit 1 on a regression
 *   baseline [--reset]                     write tooling/lighthouse/baseline.json from the results
 * The production build must already be serving at --base (see .github/workflows/lighthouse.yml).
 */

const repoRoot = resolve(import.meta.dirname, '../../../..')
const toolDir = join(repoRoot, 'tooling/lighthouse')
const resultsDir = join(repoRoot, '.lighthouseci')
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: 'string', default: 'http://localhost:3100' },
    lhci: { type: 'string', default: join(toolDir, 'node_modules/.bin/lhci') },
    summary: { type: 'string' },
    reset: { type: 'boolean', default: false },
  },
})

const config = LighthouseConfig.parse(readJson(join(toolDir, 'config.json')))

async function cookieFor(page: LighthousePage): Promise<string | null> {
  const url = signInUrl(values.base!, page)
  if (!url) return null
  const res = await fetch(url, { redirect: 'manual' })
  const cookie = cookiePair(res.headers.getSetCookie(), TEST_SESSION_COOKIE)
  if (!cookie) {
    throw new Error(
      `sign_in_failed: ${page.id} (HTTP ${res.status}); start the server with SCM_TEST_AUTH=1, a secret and no Clerk keys`,
    )
  }
  return cookie
}

async function collect() {
  rmSync(resultsDir, { recursive: true, force: true })
  const rcDir = join(repoRoot, '.lighthouseci-rc')
  mkdirSync(rcDir, { recursive: true })
  for (const page of config.pages) {
    const rc = rcFor(page, config, values.base!, await cookieFor(page))
    const rcPath = join(rcDir, `${page.id}.json`)
    writeFileSync(rcPath, JSON.stringify(rc))
    process.stdout.write(`lighthouse: ${page.id} ${page.path} x${config.runs}\n`)
    const r = spawnSync(values.lhci!, ['collect', `--config=${rcPath}`, '--additive'], {
      cwd: repoRoot,
      stdio: 'inherit',
    })
    if (r.status !== 0) throw new Error(`lhci_collect_failed: ${page.id} (exit ${r.status})`)
  }
  rmSync(rcDir, { recursive: true, force: true })
}

function judgeResults(): Evaluation {
  const files = readdirSync(resultsDir).filter((f) => /^lhr-.*\.json$/.test(f))
  if (files.length === 0) throw new Error('no_results: run `collect` first')
  const readings = files.map((f) => readRun(readJson(join(resultsDir, f))))
  const baseline = LighthouseBaseline.parse(readJson(join(toolDir, 'baseline.json')))
  return evaluate(readings, config, baseline, {
    bundle: BundleBudgets.parse(readJson(join(repoRoot, 'apps/web/bundle-budgets.json'))),
    debt: BundleBaseline.parse(readJson(join(repoRoot, 'apps/web/bundle-baseline.json'))),
  })
}

async function main(): Promise<number> {
  const command = positionals[0]
  if (command === 'collect') {
    await collect()
    return 0
  }
  if (command === 'report') {
    const e = judgeResults()
    const md = renderReport(e, { runs: config.runs })
    process.stdout.write(md)
    if (values.summary) appendFileSync(values.summary, md)
    const baseline = LighthouseBaseline.parse(readJson(join(toolDir, 'baseline.json')))
    writeFileSync(join(resultsDir, 'evaluation.json'), `${JSON.stringify(e, null, 2)}\n`)
    writeFileSync(
      join(resultsDir, 'proposed-baseline.json'),
      `${JSON.stringify(updateBaseline(baseline, e), null, 2)}\n`,
    )
    return e.failed ? 1 : 0
  }
  if (command === 'baseline') {
    const e = judgeResults()
    const old = LighthouseBaseline.parse(readJson(join(toolDir, 'baseline.json')))
    const next = updateBaseline(old, e, { reset: values.reset })
    writeFileSync(join(toolDir, 'baseline.json'), `${JSON.stringify(next, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(next)}\n`)
    return 0
  }
  process.stderr.write('usage: lighthouse collect|report|baseline (see src/lighthouse/main.ts)\n')
  return 2
}

process.exitCode = await main()
