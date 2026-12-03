#!/usr/bin/env node
// First-load JS per app route = union of the route's page chunks and every
// ancestor layout's chunks, gzipped.
//
// A route fails when it is over its budget, unless it is listed in
// bundle-baseline.json (known debt) and has not grown past its recorded size.
// The baseline only ratchets down: `node scripts/check-bundle-size.mjs --update-baseline`
// lowers or removes existing entries from the current build. It never raises an
// entry and never adds a route; new debt has to be added by hand, in review.
// `--init-baseline` creates the file once (measured + 1 KB headroom for build noise)
// and refuses to run when it already exists.
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = new URL('..', import.meta.url).pathname
const manifestPath = join(root, '.next/app-build-manifest.json')
if (!existsSync(manifestPath)) {
  console.error('size: .next/app-build-manifest.json not found; run `next build` first')
  process.exit(1)
}
const budgets = JSON.parse(readFileSync(join(root, 'bundle-budgets.json'), 'utf8'))
const pages = JSON.parse(readFileSync(manifestPath, 'utf8')).pages
const baselinePath = join(root, 'bundle-baseline.json')
const baseline = existsSync(baselinePath)
  ? JSON.parse(readFileSync(baselinePath, 'utf8')).routes
  : {}
const updateBaseline = process.argv.includes('--update-baseline')
const initBaseline = process.argv.includes('--init-baseline')
if (initBaseline && existsSync(baselinePath)) {
  console.error('size: bundle-baseline.json already exists; use --update-baseline to lower it')
  process.exit(1)
}

const gzCache = new Map()
const gz = (file) => {
  if (!gzCache.has(file)) {
    gzCache.set(file, gzipSync(readFileSync(join(root, '.next', file)), { level: 9 }).length)
  }
  return gzCache.get(file)
}

const layouts = Object.keys(pages).filter((k) => k.endsWith('/layout'))
const rows = []
for (const key of Object.keys(pages).filter((k) => k.endsWith('/page'))) {
  const route = key.slice(0, -'/page'.length) || '/'
  const files = new Set(pages[key])
  for (const l of layouts) {
    const dir = l.slice(0, -'/layout'.length)
    if (route === dir || route.startsWith(dir + '/') || dir === '') {
      for (const f of pages[l]) files.add(f)
    }
  }
  const bytes = [...files].filter((f) => f.endsWith('.js')).reduce((n, f) => n + gz(f), 0)
  const kb = bytes / 1024
  const isPublic = budgets.publicRoutes.includes(route)
  const budget = isPublic ? budgets.publicKb : budgets.appKb
  const allowed = baseline[route]
  const ok = kb <= budget || (allowed !== undefined && kb <= allowed)
  rows.push({ route, kind: isPublic ? 'public' : 'app', kb, budget, allowed, ok })
}

rows.sort((a, b) => a.route.localeCompare(b.route))
const w = Math.max(...rows.map((r) => r.route.length))
for (const r of rows) {
  const mark = !r.ok ? 'FAIL' : r.kb > r.budget ? 'debt' : 'ok  '
  const debt = r.allowed !== undefined ? `  (baseline ${r.allowed} KB)` : ''
  console.log(
    `${mark} ${r.route.padEnd(w)}  ${r.kind.padEnd(6)} ${r.kb.toFixed(1).padStart(6)} KB / ${r.budget} KB${debt}`,
  )
}

if (updateBaseline || initBaseline) {
  const next = {}
  for (const r of rows) {
    if (r.kb <= r.budget) continue
    if (initBaseline) next[r.route] = Math.ceil(r.kb) + 1
    else if (r.allowed !== undefined) next[r.route] = Math.min(r.allowed, Math.ceil(r.kb) + 1)
  }
  writeFileSync(
    baselinePath,
    JSON.stringify(
      {
        $comment:
          'Known first-load JS debt in KB (gzip). Entries may only go down; delete a route once it meets its budget.',
        routes: next,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(`size: baseline now lists ${Object.keys(next).length} route(s)`)
}

const stale = Object.keys(baseline).filter((k) => {
  const r = rows.find((x) => x.route === k)
  return !r || r.kb <= r.budget
})
if (stale.length) console.log(`size: baseline entries no longer needed: ${stale.join(', ')}`)
const debtCount = rows.filter((r) => r.ok && r.kb > r.budget).length
if (debtCount) console.log(`size: ${debtCount} route(s) over budget but within recorded baseline`)
const failed = rows.filter((r) => !r.ok)
if (failed.length && !initBaseline) {
  console.error(`size: ${failed.length} route(s) over budget`)
  process.exit(1)
}
if (budgets.appGoalKb !== undefined) {
  const overGoal = rows.filter((r) => r.kind === 'app' && r.kb > budgets.appGoalKb).length
  if (overGoal) {
    console.log(
      `size: ${overGoal} app route(s) above the ${budgets.appGoalKb} KB goal (ceiling ${budgets.appKb} KB; not enforced)`,
    )
  }
}
console.log(`size: ${rows.length} routes checked, none grew past budget or baseline`)
