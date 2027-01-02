import { parseArgs } from 'node:util'
import {
  getCoverageReport,
  getVenueVerdicts,
  ingestCandidate,
  recomputeVenueTruth,
  refreshCoverage,
  runLlmJudge,
  runVenueDedupe,
  venueEvidence,
  verdictDistribution,
  type Database,
  type DedupeResult,
  type JudgeRunResult,
  type VerdictCount,
  type VenueActor,
} from '@scm/core'
import type { CrawlRun } from '@scm/core/crawler'
import type { VenueCandidate } from '@scm/contract'
import {
  isCrawlError,
  loadRegistryConfig,
  overtureProviderFor,
  planSource,
  type SourcePlan,
} from '@scm/crawler'
import { createWriteStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { coverageTable } from './coverage'
import { seoDryRun, seoTable } from './seo'
import {
  JUDGE_ACTOR,
  judgeConfig,
  judgeModel,
  judgePacing,
  llmProviderFromEnv,
  storeSnapshotText,
} from './crawl-verification'
import { describeConfig, loadEnv } from './env'
import {
  overtureReport,
  overtureSample,
  overtureTable,
  sampleCsv,
  type OvertureReport,
} from './overture'
import { DEDUPE_ACTOR, runGeocodeTick, type GeocodeTickResult } from './geocode'
import { runUntilFinished } from './run'
import { createRuntime, memoryContentStore } from './runtime'

/*
 * pnpm --filter @scm/worker crawl --area <id> --sources <id,id> [--dry-run]
 *
 * Runs one crawl per source, one after the other, working the queue in this process, then
 * prints each run's counts and the totals. A dry run uses an in-memory database and snapshot
 * store and sends nothing to the ingest endpoint; it still calls the real sources (subject to
 * robots.txt and rate limits). It then merges the candidates into that in-memory database
 * with the real ingest logic, in source order, so the report says how many would have been
 * new venues and how many would have merged into one already seen.
 */

const SLUG = /^[a-z][a-z0-9_]{1,40}$/

const HELP = `Usage: crawl --area <id> --sources <id,id,...> [options]

  --area <ids>            Area id(s) from config/areas.json, comma separated, or
                          "provinces" for every province and city. Default for a source
                          with its own scope (exa): Ho Chi Minh City and Ha Noi
  --sources <ids>         Registry source ids, comma separated, run in order:
                          ${loadRegistryConfig()
                            .sources.map((s) => s.id)
                            .join(', ')}
  --source <id>           One source (same as --sources <id>)
  --dry-run               In-memory database, nothing sent to ingest. A paid source (exa)
                          is not called: its queries and estimated cost are printed
  --force                 Crawl units (cells, localities) that are not due yet
  --max-units <n>         Most units per run (the rest stay due)
  --max-pages <n>         Page budget per run
  --max-llm-tokens <n>    LLM token budget per run
  --timeout-minutes <n>   Stop a run after this long (default 30)
  --show <n>              Print the first n candidates (dry run)
  --coverage              Dry run: build the coverage report of the merged venues
  --seo                   Dry run: slugs, area pages and indexability per province (ADR 0043)
  --dedupe                After the runs, run the venue matcher over what was ingested (dry run)
  --geocode <n>           After the runs, geocode venues with at most n requests (dry run;
                          needs GEOCODER=nominatim, paced by the Nominatim usage policy)
  --verify                Dry run: corroborate every merged venue and print the verdicts
                          per field (ADR 0045)
  --verify-dump <file>    Dry run: write each venue's observations, verdicts and filtered
                          snapshot text as JSON lines (golden-set labelling)
  --judge                 Dry run: run the LLM judge once (needs a key; logs not_configured
                          otherwise, and the daily budget applies). For a real run on the
                          live database use the judge command: judge --limit <n> [--area <id>]
  --sample <file>         Dry run with the overture source: write 100 of the places it kept,
                          picked with a fixed seed, as CSV without phone numbers, for a
                          person to judge (ADR 0073)
  --list-areas            Print the configured areas and exit
`

type Args = {
  area?: string
  source?: string
  sources?: string
  'dry-run'?: boolean
  force?: boolean
  'max-units'?: string
  'max-pages'?: string
  'max-llm-tokens'?: string
  'timeout-minutes'?: string
  show?: string
  coverage?: boolean
  seo?: boolean
  dedupe?: boolean
  geocode?: string
  verify?: boolean
  'verify-dump'?: string
  judge?: boolean
  sample?: string
  'list-areas'?: boolean
  help?: boolean
}

export type CliIo = { out: (s: string) => void; err: (s: string) => void }

const int = (v: string | undefined, name: string): number | undefined => {
  if (v === undefined) return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`--${name} must be a positive integer`)
  return n
}

class UsageError extends Error {}

/** --sources a,b or --source a: registry ids, de-duplicated, in the order given. */
export function sourceList(args: Pick<Args, 'source' | 'sources'>): string[] {
  if (args.source !== undefined && args.sources !== undefined) {
    throw new UsageError('use --source or --sources, not both')
  }
  const raw = args.sources ?? args.source
  if (raw === undefined) throw new UsageError('--sources is required')
  const ids = [...new Set(raw.split(',').map((s) => s.trim()))].filter(Boolean)
  if (ids.length === 0) throw new UsageError('--sources is required')
  const bad = ids.find((id) => !SLUG.test(id))
  if (bad !== undefined) throw new UsageError(`--sources: not a source id: ${JSON.stringify(bad)}`)
  return ids
}

/**
 * --area a,b or --area provinces: area ids, de-duplicated, in the order given. "provinces"
 * stands for every province and city (they partition the country).
 */
export function areaList(raw: string, areas: readonly { id: string; kind: string }[]): string[] {
  const ids = [...new Set(raw.split(',').map((s) => s.trim()))].filter(Boolean)
  const out: string[] = []
  for (const id of ids) {
    if (id === 'provinces') {
      for (const a of areas) if (a.kind === 'province' || a.kind === 'city') out.push(a.id)
    } else out.push(id)
  }
  if (out.length === 0) throw new UsageError('--area is required')
  return [...new Set(out)]
}

/** How the in-memory ingest answered, by outcome (dry runs). */
export type MergeCounts = {
  created: number
  /** Joined a venue seen earlier (matched, updated or unchanged). */
  merged: number
  /** Held for review: more than one venue could be the same place. */
  ambiguous: number
  outcomes: Record<string, number>
}

const emptyMerge = (): MergeCounts => ({ created: 0, merged: 0, ambiguous: 0, outcomes: {} })

const DRY_RUN_ACTOR: VenueActor = { kind: 'service', id: 'crawler-dry-run' }

/** Ingests candidates into the (in-memory) database and counts the outcomes. */
export async function mergeLocally(
  db: Database,
  candidates: VenueCandidate[],
  now: Date = new Date(),
  onOutcome: (c: VenueCandidate, outcome: string) => void = () => {},
): Promise<MergeCounts> {
  const m = emptyMerge()
  for (const c of candidates) {
    let outcome: string
    try {
      outcome = (await ingestCandidate(db, DRY_RUN_ACTOR, c, { now })).outcome
    } catch (e) {
      const code = (e as { code?: unknown }).code
      outcome = `rejected:${typeof code === 'string' ? code : 'internal_error'}`
    }
    onOutcome(c, outcome)
    m.outcomes[outcome] = (m.outcomes[outcome] ?? 0) + 1
    if (outcome === 'created') m.created++
    else if (outcome === 'ambiguous') m.ambiguous++
    else if (outcome === 'matched' || outcome === 'updated' || outcome === 'unchanged') m.merged++
  }
  return m
}

const add = (into: Record<string, number>, from: Record<string, number>) => {
  for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v
}

function summary(run: CrawlRun) {
  return {
    runId: run.id,
    area: run.areaId,
    source: run.sourceId ?? run.source,
    kind: run.source,
    dryRun: run.dryRun,
    status: run.status,
    stopReason: run.stopReason,
    discovered: run.discovered,
    pagesFetched: run.pagesFetched,
    snapshots: run.snapshots,
    extracted: run.extracted,
    candidates: run.candidates,
    emitted: run.emitted,
    skipped: run.skipped,
    errors: run.errors,
    outcomes: run.outcomes,
    droppedByReason: run.reasons,
    llm: {
      calls: run.llmCalls,
      inputTokens: run.llmInputTokens,
      outputTokens: run.llmOutputTokens,
    },
  }
}

type RunReport = ReturnType<typeof summary> & { merge?: MergeCounts }

export type Report = {
  area: string
  dryRun: boolean
  runs: RunReport[]
  /** --geocode: what the geocoder made of the ingested venues. */
  geocode?: GeocodeTickResult
  /** --dedupe: what the venue matcher made of the ingested venues (ADR 0037). */
  dedupe?: DedupeResult
  /** --verify: facts and venues per field and verdict (ADR 0045). */
  verdicts?: VerdictCount[]
  /** --judge: the judge run's counters. */
  judge?: JudgeRunResult
  /** --verify-dump: venues written. */
  dumped?: number
  /** Paid sources (exa) in a dry run: what a run would ask and cost. Nothing was called. */
  plans?: Record<string, SourcePlan>
  /** Overture dry runs: counts per province and sport, matches, drops (ADR 0073). */
  overture?: OvertureReport
  /** Sources that could not start, with the code (source_not_configured...). */
  notStarted: Record<string, string>
  totals: {
    fetched: number
    candidates: number
    emitted: number
    errors: number
    droppedByReason: Record<string, number>
    merge?: MergeCounts
  }
}

export function totals(runs: RunReport[], dryRun: boolean): Report['totals'] {
  const t: Report['totals'] = {
    fetched: 0,
    candidates: 0,
    emitted: 0,
    errors: 0,
    droppedByReason: {},
    ...(dryRun ? { merge: emptyMerge() } : {}),
  }
  for (const r of runs) {
    t.fetched += r.pagesFetched
    t.candidates += r.candidates
    t.emitted += r.emitted
    t.errors += r.errors
    add(t.droppedByReason, r.droppedByReason)
    if (t.merge && r.merge) {
      t.merge.created += r.merge.created
      t.merge.merged += r.merge.merged
      t.merge.ambiguous += r.merge.ambiguous
      add(t.merge.outcomes, r.merge.outcomes)
    }
  }
  return t
}

/** A short table for people (stderr); the JSON on stdout is the record. */
export function table(report: Report): string {
  const multi = new Set(report.runs.map((r) => r.area)).size > 1
  const rows: string[][] = [['source', 'status', 'fetched', 'candidates', 'merged', 'dropped']]
  const dropped = (d: Record<string, number>) =>
    Object.entries(d)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}=${v}`)
      .join(' ') || '-'
  for (const r of report.runs) {
    rows.push([
      multi ? `${r.area}/${r.source}` : r.source,
      r.stopReason ? `${r.status}(${r.stopReason})` : r.status,
      String(r.pagesFetched),
      String(r.candidates),
      r.merge ? String(r.merge.merged) : '-',
      dropped(r.droppedByReason),
    ])
  }
  for (const [id, code] of Object.entries(report.notStarted)) {
    rows.push([id, `not_started(${code})`, '-', '-', '-', '-'])
  }
  const t = report.totals
  rows.push([
    'total',
    '',
    String(t.fetched),
    String(t.candidates),
    t.merge ? String(t.merge.merged) : '-',
    dropped(t.droppedByReason),
  ])
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  return rows
    .map((r) =>
      r
        .map((c, i) => c.padEnd(widths[i]!))
        .join('  ')
        .trimEnd(),
    )
    .join('\n')
}

const usd = (micros: number) => `$${(micros / 1_000_000).toFixed(3)}`

/** A paid source's planned queries, one per line, then the totals (stderr). */
export function planTable(label: string, p: SourcePlan): string {
  const lines = p.queries.map(
    (q) => `${q.withinCaps ? ' ' : '-'} ${usd(q.costMicros)}  ${q.unit}  ${q.query}`,
  )
  return [
    `${label}: planned queries, nothing was called ('-' is over the caps)`,
    ...lines,
    `${label}: ${p.requests} requests in ${p.units} units, at most ${usd(p.costMicros)};` +
      ` one run within the caps: ${p.capped.requests} requests, at most ${usd(p.capped.costMicros)}`,
  ].join('\n')
}

/** Every area's plan together: the whole pass, and what the caps let through on the first day. */
export function planTotal(plans: SourcePlan[]): string {
  const sum = (f: (p: SourcePlan) => number) => plans.reduce((n, p) => n + f(p), 0)
  return (
    `all areas: ${sum((p) => p.requests)} requests, at most ${usd(sum((p) => p.costMicros))};` +
    ` first day within the caps: ${sum((p) => p.capped.requests)} requests,` +
    ` at most ${usd(sum((p) => p.capped.costMicros))}`
  )
}

function brief(c: VenueCandidate) {
  const fields: Record<string, number> = {}
  for (const o of c.observations) fields[o.field] = (fields[o.field] ?? 0) + 1
  const name = c.observations.find((o) => o.field === 'name')?.value
  return { sourceRef: c.sourceRef, name, fields }
}

/**
 * One JSON line per live venue: observations, verdicts and the filtered text of each cited
 * snapshot (the text an LLM judge would read), for hand-labelling a golden set.
 */
async function dumpEvidence(
  rt: Awaited<ReturnType<typeof createRuntime>>,
  path: string,
): Promise<number> {
  const out = createWriteStream(path, { encoding: 'utf8' })
  const reader = storeSnapshotText(rt.blobs)
  let n = 0
  for await (const v of venueEvidence(rt.db, DRY_RUN_ACTOR)) {
    const names = v.observations.filter((o) => o.field === 'name').map((o) => String(o.value))
    const texts = []
    for (const s of v.snapshots) {
      const text = await reader.text(s, {
        allowedPhones: [],
        focus: [v.name, ...names],
        maxChars: 3000,
      })
      texts.push({ key: s.key, source: s.source, url: s.url, kind: s.kind, text })
    }
    const view = await getVenueVerdictsSafe(rt.db, v.venueId)
    out.write(`${JSON.stringify({ ...v, verdicts: view, texts })}\n`)
    n++
  }
  await new Promise<void>((ok, fail) => out.end((e?: Error | null) => (e ? fail(e) : ok())))
  return n
}

async function getVenueVerdictsSafe(db: Database, venueId: string) {
  try {
    return (await getVenueVerdicts(db, venueId)).verdicts.map(
      ({ evidence: _e, computedAt: _c, ruleVersion: _r, ...v }) => v,
    )
  } catch {
    return []
  }
}

export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
  overrides: Parameters<typeof createRuntime>[1] = {},
): Promise<number> {
  let args: Args
  try {
    args = parseArgs({
      args: argv,
      options: {
        area: { type: 'string' },
        source: { type: 'string' },
        sources: { type: 'string' },
        'dry-run': { type: 'boolean' },
        force: { type: 'boolean' },
        'max-units': { type: 'string' },
        'max-pages': { type: 'string' },
        'max-llm-tokens': { type: 'string' },
        'timeout-minutes': { type: 'string' },
        show: { type: 'string' },
        coverage: { type: 'boolean' },
        seo: { type: 'boolean' },
        dedupe: { type: 'boolean' },
        geocode: { type: 'string' },
        verify: { type: 'boolean' },
        'verify-dump': { type: 'string' },
        judge: { type: 'boolean' },
        sample: { type: 'string' },
        'list-areas': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
    }).values
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${HELP}`)
    return 2
  }
  if (args.help) {
    io.out(HELP)
    return 0
  }

  const dryRun = Boolean(args['dry-run'])
  let config
  try {
    config = loadEnv(dryRun ? { ...env, DATABASE_URL: 'pglite://memory' } : env)
  } catch (e) {
    io.err(`${(e as Error).message}\n`)
    return 2
  }

  let maxPages: number | undefined
  let maxLlmTokens: number | undefined
  let maxUnits: number | undefined
  let timeoutMinutes: number
  let show: number
  let geocodeRequests: number | undefined
  let sources: string[] = []
  try {
    maxPages = int(args['max-pages'], 'max-pages')
    maxUnits = int(args['max-units'], 'max-units')
    maxLlmTokens = int(args['max-llm-tokens'], 'max-llm-tokens')
    timeoutMinutes = int(args['timeout-minutes'], 'timeout-minutes') ?? 30
    show = args.show === undefined ? 0 : (int(args.show, 'show') ?? 0)
    geocodeRequests = int(args.geocode, 'geocode')
    if ((args.dedupe || geocodeRequests) && !dryRun) {
      throw new UsageError(
        '--dedupe and --geocode need --dry-run (the scheduler runs them for real)',
      )
    }
    if ((args.verify || args['verify-dump'] || args.judge) && !dryRun) {
      throw new UsageError(
        '--verify, --verify-dump and --judge need --dry-run (the scheduler runs them for real)',
      )
    }
    if (geocodeRequests && config.GEOCODER === 'off') {
      throw new UsageError('geocoder_not_configured: set GEOCODER=nominatim')
    }
    if (!args['list-areas']) {
      sources = sourceList(args)
      if (args.sample !== undefined && (!dryRun || !sources.includes('overture'))) {
        throw new UsageError('--sample needs --dry-run and the overture source')
      }
      if (!dryRun && !config.INGEST_URL) {
        throw new UsageError('ingest_not_configured: set INGEST_URL, or use --dry-run')
      }
    }
  } catch (e) {
    if (!(e instanceof UsageError)) throw e
    io.err(`${e.message}\n\n${HELP}`)
    return 2
  }

  const described = {
    ...describeConfig(config),
    ...(dryRun ? { snapshots: { kind: 'memory' } } : {}),
  }
  io.err(`${JSON.stringify({ event: 'config', ...described })}\n`)
  const rt = await createRuntime(config, {
    blobs: dryRun ? memoryContentStore() : undefined,
    // The CLI works the queue itself: check for the end of the run often.
    limits: { finalizeEverySeconds: 1 },
    pollingIntervalSeconds: 1,
    // Off until the owner turns them on; a dry run is how the owner decides.
    enableSources: dryRun ? ['overture', 'sporta', 'alodatlich', 'onto'] : [],
    log: (e) => io.err(`${JSON.stringify(e)}\n`),
    ...overrides,
  })
  try {
    if (args['list-areas']) {
      for (const a of rt.areas) {
        io.out(`${a.id}\t${a.name}\trecrawl: ${JSON.stringify(a.recrawl)}\n`)
      }
      return 0
    }
    let areaIds: string[]
    try {
      // Without --area: the default scope of the sources, when each one has the same.
      const scopes = new Set(sources.map((s) => rt.adapters[s]?.defaultAreas?.join(',') ?? ''))
      areaIds = areaList(args.area ?? (scopes.size === 1 ? [...scopes][0]! : ''), rt.areas)
    } catch (e) {
      if (!(e instanceof UsageError)) throw e
      io.err(`${e.message}\n\n${HELP}`)
      return 2
    }
    const report: Report = {
      area: areaIds.join(','),
      dryRun,
      runs: [],
      notStarted: {},
      totals: totals([], dryRun),
    }
    const overtureOutcomes = new Map<string, string>()
    // The daily cost cap is one for every run of the day, so the areas' plans share it.
    let plannedMicros = 0
    for (const [areaId, source] of areaIds.flatMap((a) => sources.map((s) => [a, s] as const))) {
      const label = areaIds.length > 1 ? `${areaId}:${source}` : source
      const adapter = rt.adapters[source]
      let started
      try {
        if (dryRun && adapter?.paid) {
          const plan = planSource(adapter, rt.areas, areaId, {
            maxUnits,
            maxRequests: config.EXA_MAX_REQUESTS_PER_RUN,
            maxCostMicros: config.EXA_DAILY_COST_MICROS - plannedMicros,
          })
          plannedMicros += plan.capped.costMicros
          report.plans = { ...report.plans, [label]: plan }
          io.err(`${planTable(label, plan)}\n`)
          continue
        }
        started = await rt.pipeline.startRun({
          areaId,
          source,
          trigger: 'cli',
          dryRun,
          maxPages,
          maxLlmTokens,
          force: args.force,
          maxUnits,
        })
      } catch (e) {
        if (!isCrawlError(e)) throw e
        io.err(
          `${JSON.stringify({ event: 'source_not_started', area: areaId, source, code: e.code })}\n`,
        )
        report.notStarted[label] = e.code
        continue
      }
      const before = rt.dryRunSink.received.length
      const run = await runUntilFinished(rt, started.id, { timeoutMs: timeoutMinutes * 60_000 })
      const r: RunReport = summary(run)
      if (dryRun) {
        r.merge = await mergeLocally(
          rt.db,
          rt.dryRunSink.received.slice(before),
          new Date(),
          (c, outcome) => {
            if (c.source === 'overture') overtureOutcomes.set(c.sourceRef, outcome)
          },
        )
      }
      report.runs.push(r)
    }
    report.totals = totals(report.runs, dryRun)
    if (geocodeRequests) {
      report.geocode = await runGeocodeTick(rt.db, rt.geocoder!, {
        now: () => new Date(),
        maxRequests: geocodeRequests,
      })
    }
    if (args.dedupe) {
      // The scheduler merges a capped number per night, and groups of three over several. A dry
      // run shows where that ends.
      let merged = 0
      for (let pass = 0; pass < 6; pass++) {
        const r = await runVenueDedupe(rt.db, DEDUPE_ACTOR, {
          maxAutoMerges: Number.MAX_SAFE_INTEGER,
        })
        merged += r.merged
        report.dedupe = { ...r, merged }
        if (r.merged === 0) break
      }
    }
    if (args.verify || args['verify-dump'] || args.judge) {
      // After merges: every live venue's verdicts as of now.
      await recomputeVenueTruth(rt.db, DRY_RUN_ACTOR, { now: new Date() })
    }
    if (args.judge) {
      report.judge = await runLlmJudge(
        rt.db,
        JUDGE_ACTOR,
        {
          model: judgeModel(llmProviderFromEnv(config)),
          snapshots: storeSnapshotText(rt.blobs),
        },
        { config: judgeConfig(config), trigger: 'cli', pacing: judgePacing(config) },
      )
    }
    if (args.verify || args.judge) report.verdicts = await verdictDistribution(rt.db)
    const overtureRow = rt.sources.find((s) => s.id === 'overture')
    const provider = overtureRow && overtureProviderFor(overtureRow, rt.datasets, rt.sources)
    if (dryRun && provider && report.runs.some((r) => r.source === 'overture')) {
      const prepared = await provider.prepare()
      const areas = new Set(areaIds)
      report.overture = await overtureReport(rt.db, DRY_RUN_ACTOR, {
        prepared,
        areas,
        outcomes: overtureOutcomes,
      })
      if (args.sample) {
        const places = overtureSample(prepared.places.filter((p) => areas.has(p.provinceId)))
        await writeFile(args.sample, sampleCsv(places), { mode: 0o600 })
      }
    }
    if (args['verify-dump']) {
      report.dumped = await dumpEvidence(rt, args['verify-dump'])
    }
    io.out(`${JSON.stringify(report, null, 2)}\n`)
    for (const c of rt.dryRunSink.received.slice(0, show)) io.out(`${JSON.stringify(brief(c))}\n`)
    io.err(`${table(report)}\n`)
    if (report.overture) io.err(`${overtureTable(report.overture)}\n`)
    if (args.coverage && dryRun) {
      await refreshCoverage(rt.db, { classifier: rt.coverageClassifier, now: new Date() })
      const cov = await getCoverageReport(rt.db, { as: 'worker' })
      io.err(`${coverageTable(cov)}\n`)
    }
    if (args.seo && dryRun) {
      const seo = await seoDryRun(rt.db, await rt.seoClassifier())
      io.err(`${seoTable(seo.report, seo.sitemap)}\n`)
    }
    const plans = Object.values(report.plans ?? {})
    if (plans.length > 1) io.err(`${planTotal(plans)}\n`)
    const ok =
      report.runs.length + plans.length > 0 &&
      Object.keys(report.notStarted).length === 0 &&
      report.runs.every((r) => r.status === 'succeeded')
    return ok ? 0 : 1
  } finally {
    await rt.stop()
  }
}
