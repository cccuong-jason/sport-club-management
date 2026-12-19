import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { parseArgs } from 'node:util'
import {
  createConfigReader,
  effectiveJobs,
  OpsError,
  type ContentStore,
  type Database,
  type GoldenJudgeReport,
  type GoldenVenue,
  type JudgeModel,
  type JudgeRunResult,
  type JudgeSelection,
} from '@scm/core'
import { loadAreas } from '@scm/crawler'
import {
  crawlVerificationLive,
  goldenJudgeHandler,
  judgeHandler,
  judgeModel,
  judgePacing,
  llmProviderFromEnv,
  parseGoldenSet,
} from './crawl-verification'
import { describeConfig, jobSwitches, loadEnv, type WorkerEnv } from './env'
import { crawlContentStore, openDatabase } from './runtime'
import { createScheduler } from './scheduler'

/*
 * judge --limit <n> [--area <ids>]     the most urgent venues (the job's order)
 * judge --top <n> [--area <ids>]       the venues with the most evidence (default: Ha Noi and
 *                                      Ho Chi Minh City), to prove a model before paying
 * judge --golden [--limit <n>]         the judge against the hand-labelled golden set, dry
 *
 * One real LLM judge run now (ADR 0045), for an operator who will not wait for the 04:30
 * job. Same code, budgets, pacing and config as the job (`crawl_verification_judge`), and the
 * same lease: while the scheduled run holds it this exits 3 without calling the model, and the
 * job skips while this run holds it. Runs are logged with trigger `cli` (`golden` for the
 * evaluation, which records nothing for the venues and only scores the answers).
 */

export const JUDGE_HELP = `Usage: judge --limit <n> [--area <ids>]
       judge --top <n> [--area <ids>]
       judge --golden [--limit <n>]

  --limit <n>    Most venues this run, most urgent first (conflicts, stale facts, single
                 sources); with --golden, most golden venues to evaluate (default 20)
  --top <n>      The n venues with the most evidence (most source families and snapshots,
                 named first, at least one snapshot), default areas ha-noi,ho-chi-minh-city
  --area <ids>   Only venues placed in these provinces or cities, comma separated (area ids
                 from config/areas.json, e.g. ha-noi,ho-chi-minh-city)
  --golden       Judge the golden set's venues (packages/core/config/crawl-verification-
                 golden.json) found in the database without recording anything, and print
                 per field: supported answers on correct values, supported answers on wrong
                 values (should have been refused), contradictions, abstentions
  --list-areas   Print the province and city ids and exit

The daily token and cost budgets, the call pacing (LLM_MIN_CALL_INTERVAL_MS) and the rate-limit
stop apply to every mode; answers are cached, so a second run of the same venues costs no call.

Exit codes: 0 the run finished (or stopped on a budget or a rate limit: the next run goes on),
1 the run failed or the judge is not configured, 2 usage or configuration error,
3 another judge run (the scheduled job) holds the lease.
`

export const TOP_DEFAULT_AREAS = ['ha-noi', 'ho-chi-minh-city'] as const
const GOLDEN_DEFAULT_LIMIT = 20

const JOB = 'crawl_verification_judge' as const

/** Run ends that are normal for a paced, budgeted run: the next one goes on from here. */
const EXPECTED_STOPS = new Set(['budget_tokens', 'budget_cost', 'rate_limited'])

export type JudgeCliIo = { out: (s: string) => void; err: (s: string) => void }

export type JudgeCliDeps = {
  /** The database and content store (tests); default: from the environment, checked. */
  open?: (
    env: WorkerEnv,
  ) => Promise<{ db: Database; blobs: Pick<ContentStore, 'get'>; close: () => Promise<void> }>
  /** The model (tests); default: the configured provider. */
  model?: JudgeModel | null
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  holder?: string
  /** The golden set (tests); default: packages/core/config/crawl-verification-golden.json. */
  golden?: GoldenVenue[]
}

class UsageError extends Error {}

/** The province and city ids `--area` accepts (venues are placed per province). */
export function judgeAreaIds(): string[] {
  return loadAreas()
    .filter((a) => a.kind === 'province' || a.kind === 'city')
    .map((a) => a.id)
}

const GOLDEN_FILE = new URL(
  '../../../packages/core/config/crawl-verification-golden.json',
  import.meta.url,
)

async function loadGolden(): Promise<GoldenVenue[]> {
  return parseGoldenSet(JSON.parse(await readFile(GOLDEN_FILE, 'utf8')) as unknown)
}

type Mode =
  | { kind: 'run'; selection: JudgeSelection; limit: number; areaIds?: string[] }
  | { kind: 'golden'; limit: number }

const count = (v: string, name: string) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0 || n > 10_000) {
    throw new UsageError(`--${name} must be an integer from 1 to 10000`)
  }
  return n
}

/** The run the arguments ask for, or a UsageError. */
export function judgeMode(args: {
  limit?: string
  top?: string
  area?: string
  golden?: boolean
}): Mode {
  const modes = [args.limit !== undefined && !args.golden, args.top !== undefined, args.golden]
  if (modes.filter(Boolean).length !== 1) {
    throw new UsageError('give one of --limit <n>, --top <n> or --golden')
  }
  let areaIds: string[] | undefined
  if (args.area !== undefined) {
    if (args.golden) throw new UsageError('--area does not apply to --golden')
    const known = new Set(judgeAreaIds())
    areaIds = [...new Set(args.area.split(',').map((a) => a.trim()))].filter(Boolean)
    const bad = areaIds.find((a) => !known.has(a))
    if (bad !== undefined || areaIds.length === 0) {
      throw new UsageError(`--area: not a province or city id: ${JSON.stringify(bad ?? '')}`)
    }
  }
  if (args.golden) {
    return {
      kind: 'golden',
      limit: args.limit === undefined ? GOLDEN_DEFAULT_LIMIT : count(args.limit, 'limit'),
    }
  }
  if (args.top !== undefined) {
    return {
      kind: 'run',
      selection: 'top',
      limit: count(args.top, 'top'),
      areaIds: areaIds ?? [...TOP_DEFAULT_AREAS],
    }
  }
  return { kind: 'run', selection: 'urgent', limit: count(args.limit!, 'limit'), areaIds }
}

const SCORE_COLUMNS = [
  ['supportedCorrect', 'supported+correct'],
  ['supportedWrong', 'supported+wrong'],
  ['contradictedWrong', 'contradicted+wrong'],
  ['contradictedCorrect', 'contradicted+correct'],
  ['abstained', 'abstained'],
  ['rejected', 'rejected'],
  ['missing', 'missing'],
  ['unlabelled', 'unlabelled'],
] as const

/** The golden evaluation per field as a short table for people (stderr). */
export function goldenTable(report: GoldenJudgeReport): string {
  const fields = Object.keys(report.byField)
    .filter((f) => f !== 'total')
    .sort()
  const rows: string[][] = [['field', ...SCORE_COLUMNS.map(([, h]) => h), 'precision']]
  for (const f of [...fields, ...(report.byField.total ? ['total'] : [])]) {
    const s = report.byField[f]!
    rows.push([
      f,
      ...SCORE_COLUMNS.map(([k]) => String(s[k])),
      s.precision === null ? '-' : `${Math.round(s.precision * 1000) / 10}%`,
    ])
  }
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)))
  const table = rows.map((r) =>
    r
      .map((c, i) => c.padEnd(widths[i]!))
      .join('  ')
      .trimEnd(),
  )
  const r = report.run
  return [
    `golden: ${report.found} of ${report.goldenVenues} venues found (${report.liveVenues} live venues), ${report.evaluated} evaluated; run ${r.status}${r.stopReason ? `(${r.stopReason})` : ''}, calls ${r.calls}, cache hits ${r.cacheHits}, rate-limited ${r.rateLimited}`,
    ...table,
  ].join('\n')
}

export async function judgeMain(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: JudgeCliIo,
  deps: JudgeCliDeps = {},
): Promise<number> {
  let mode: Mode
  let config: WorkerEnv
  try {
    const args = parseArgs({
      args: argv,
      options: {
        limit: { type: 'string' },
        top: { type: 'string' },
        area: { type: 'string' },
        golden: { type: 'boolean' },
        'list-areas': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
    }).values
    if (args.help) {
      io.out(JUDGE_HELP)
      return 0
    }
    if (args['list-areas']) {
      io.out(`${judgeAreaIds().join('\n')}\n`)
      return 0
    }
    mode = judgeMode(args)
    config = loadEnv(env)
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${JUDGE_HELP}`)
    return 2
  }

  io.err(`${JSON.stringify({ event: 'config', ...describeConfig(config) })}\n`)
  const log = (e: Record<string, unknown>) => io.err(`${JSON.stringify(e)}\n`)
  const opened = deps.open
    ? await deps.open(config)
    : await openDatabase(config, log).then(({ db, close }) => ({
        db,
        blobs: crawlContentStore(config, db),
        close,
      }))
  try {
    const reader = createConfigReader(opened.db, {
      onProblem: (module, problem) => log({ event: 'config_problem', module, problem }),
    })
    let result: JudgeRunResult | null = null
    let golden: GoldenJudgeReport | null = null
    const handlerDeps = {
      db: opened.db,
      blobs: opened.blobs,
      model: deps.model === undefined ? judgeModel(llmProviderFromEnv(config)) : deps.model,
      config: crawlVerificationLive(reader, config, env),
      pacing: judgePacing(config),
      sleep: deps.sleep,
    }
    const handler =
      mode.kind === 'golden'
        ? goldenJudgeHandler(handlerDeps, {
            golden: deps.golden ?? (await loadGolden()),
            limit: mode.limit,
            onReport: (r) => {
              golden = r
              result = r.run
            },
          })
        : judgeHandler(handlerDeps, {
            trigger: 'cli',
            limit: mode.limit,
            areaIds: mode.areaIds,
            selection: mode.selection,
            onResult: (r) => (result = r),
          })
    // The job's own definition and lease; enabled here even when its schedule is switched off.
    const jobs = effectiveJobs(jobSwitches(config))
      .filter((j) => j.name === JOB)
      .map((j) => ({ ...j, enabled: true }))
    const scheduler = createScheduler({
      db: opened.db,
      boss: null,
      jobs,
      handlers: { [JOB]: handler },
      holder: deps.holder ?? `cli:${hostname()}:${process.pid}`,
      log,
    })
    let outcome
    try {
      outcome = await scheduler.execute(JOB)
    } catch (e) {
      if (e instanceof OpsError && e.code === 'job_not_registered') {
        io.err('job_not_registered: start the worker once so it registers its jobs\n')
        return 2
      }
      throw e
    }
    if (outcome.status === 'skipped') {
      io.err(`lease_held: a judge run is in progress (${outcome.holder}); try again later\n`)
      return 3
    }
    const r = result as JudgeRunResult | null
    const g = golden as GoldenJudgeReport | null
    if (g) io.out(`${JSON.stringify(g, null, 2)}\n`)
    else if (r) io.out(`${JSON.stringify(r, null, 2)}\n`)
    if (!r || outcome.status === 'failed') return 1
    if (g) io.err(`${goldenTable(g)}\n`)
    else
      io.err(
        `judge ${r.status}${r.stopReason ? `(${r.stopReason})` : ''}: considered ${r.venuesConsidered}, judged ${r.judged}, calls ${r.calls}, rate-limited ${r.rateLimited}, accepted ${r.accepted}, rejected ${r.rejected}, tokens ${r.inputTokens + r.outputTokens}\n`,
      )
    if (r.status === 'succeeded') return 0
    if (r.status === 'stopped' && r.stopReason && EXPECTED_STOPS.has(r.stopReason)) return 0
    return 1
  } finally {
    await opened.close()
  }
}
