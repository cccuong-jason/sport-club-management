import { parseArgs } from 'node:util'
import { CRAWL_SOURCES, type CrawlRun, type CrawlSource } from '@scm/core/crawler'
import type { VenueCandidate } from '@scm/contract'
import { isCrawlError } from '@scm/crawler'
import { describeConfig, loadEnv } from './env'
import { runUntilFinished } from './run'
import { createRuntime, memoryContentStore } from './runtime'

/*
 * pnpm --filter @scm/worker crawl --area <id> --source <source> [--dry-run]
 *
 * Starts one crawl run and works it to the end in this process, then prints
 * the run's counts. A dry run uses an in-memory database and snapshot store
 * and sends nothing to the ingest endpoint; it still calls the real sources
 * (subject to their keys, robots.txt and rate limits).
 */

const HELP = `Usage: crawl --area <id> --source <source> [options]

  --area <id>             Area id from config/areas.json
  --source <source>       ${CRAWL_SOURCES.join(' | ')}
  --dry-run               In-memory database, nothing sent to ingest
  --max-pages <n>         Page budget for this run
  --max-llm-tokens <n>    LLM token budget for this run
  --timeout-minutes <n>   Stop the run after this long (default 30)
  --show <n>              Print the first n candidates (dry run)
  --list-areas            Print the configured areas and exit
`

type Args = {
  area?: string
  source?: string
  'dry-run'?: boolean
  'max-pages'?: string
  'max-llm-tokens'?: string
  'timeout-minutes'?: string
  show?: string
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

function summary(run: CrawlRun) {
  return {
    runId: run.id,
    area: run.areaId,
    source: run.source,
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
    reasons: run.reasons,
    llm: {
      calls: run.llmCalls,
      inputTokens: run.llmInputTokens,
      outputTokens: run.llmOutputTokens,
    },
  }
}

function brief(c: VenueCandidate) {
  const fields: Record<string, number> = {}
  for (const o of c.observations) fields[o.field] = (fields[o.field] ?? 0) + 1
  const name = c.observations.find((o) => o.field === 'name')?.value
  return { sourceRef: c.sourceRef, name, fields }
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
        'dry-run': { type: 'boolean' },
        'max-pages': { type: 'string' },
        'max-llm-tokens': { type: 'string' },
        'timeout-minutes': { type: 'string' },
        show: { type: 'string' },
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
  let timeoutMinutes: number
  let show: number
  try {
    maxPages = int(args['max-pages'], 'max-pages')
    maxLlmTokens = int(args['max-llm-tokens'], 'max-llm-tokens')
    timeoutMinutes = int(args['timeout-minutes'], 'timeout-minutes') ?? 30
    show = args.show === undefined ? 0 : (int(args.show, 'show') ?? 0)
    if (!args['list-areas']) {
      if (!args.area) throw new UsageError('--area is required')
      if (!args.source || !CRAWL_SOURCES.includes(args.source as CrawlSource)) {
        throw new UsageError(`--source must be one of: ${CRAWL_SOURCES.join(', ')}`)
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
    let started
    try {
      started = await rt.pipeline.startRun({
        areaId: args.area!,
        source: args.source as CrawlSource,
        trigger: 'cli',
        dryRun,
        maxPages,
        maxLlmTokens,
      })
    } catch (e) {
      if (isCrawlError(e)) {
        io.err(`${e.code}\n`)
        return 1
      }
      throw e
    }
    const run = await runUntilFinished(rt, started.id, { timeoutMs: timeoutMinutes * 60_000 })
    io.out(`${JSON.stringify(summary(run), null, 2)}\n`)
    for (const c of rt.dryRunSink.received.slice(0, show)) io.out(`${JSON.stringify(brief(c))}\n`)
    return run.status === 'succeeded' ? 0 : 1
  } finally {
    await rt.stop()
  }
}
