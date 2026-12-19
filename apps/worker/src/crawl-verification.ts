import {
  DEFAULT_JUDGE_PACING,
  DEFAULT_LLM_JUDGE_CONFIG,
  evaluateJudgeOnGolden,
  JudgeResponse,
  refreshSourceAccuracy,
  runLlmJudge,
  type ConfigReader,
  type ContentStore,
  type CrawlVerificationConfig,
  type Database,
  type GoldenJudgeReport,
  type GoldenVenue,
  type JudgeModel,
  type JudgePacing,
  type JudgeSelection,
  type JudgeRunResult,
  type LlmJudgeConfig,
  type SnapshotTextSource,
  type VenueActor,
  type VenueTruthConfig,
} from '@scm/core'
import {
  anthropicProvider,
  openAiCompatibleProvider,
  snapshotText,
  type LlmProvider,
} from '@scm/crawler'
import type { WorkerEnv } from './env'
import { counters, JobError, type JobContext } from './scheduler'

/*
 * Crawl-only verification jobs (ADR 0045). `crawl_verification_judge` asks the LLM judge
 * about conflicting, stale and single-source facts; `source_accuracy_refresh` measures each
 * source against corroborated facts and proposes priors. The judge reads stored snapshots
 * only (never the network) and is off, logged as not_configured, without a key.
 */

export const JUDGE_ACTOR: VenueActor = { kind: 'service', id: 'crawl-verification-judge' }
export const ACCURACY_ACTOR: VenueActor = { kind: 'service', id: 'source-accuracy' }

/** The configured provider: Anthropic (default) or an OpenAI-compatible endpoint. */
export function llmProviderFromEnv(
  env: WorkerEnv,
  opts: { fetch?: typeof fetch } = {},
): LlmProvider {
  if (env.LLM_PROVIDER === 'openai_compatible') {
    return openAiCompatibleProvider({
      baseUrl: env.LLM_BASE_URL,
      apiKey: env.LLM_API_KEY,
      model: env.LLM_MODEL,
      jsonMode: env.LLM_JSON_MODE,
      fetch: opts.fetch,
    })
  }
  return anthropicProvider({
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.ANTHROPIC_JUDGE_MODEL,
    fetch: opts.fetch,
  })
}

/** The crawler's provider as core's JudgeModel (the answer's schema is core's). */
export function judgeModel(provider: LlmProvider): JudgeModel {
  return {
    provider: provider.kind,
    model: provider.model,
    availability: () => provider.availability(),
    async judge(prompt) {
      return provider.generate({
        system: prompt.system,
        user: prompt.user,
        schema: JudgeResponse,
        schemaName: 'judge_response',
        maxOutputTokens: prompt.maxOutputTokens,
      })
    },
  }
}

/** Snapshot bytes from the content store, as filtered text (crawler's snapshotText). */
export function storeSnapshotText(blobs: Pick<ContentStore, 'get'>): SnapshotTextSource {
  return {
    async text(s, ctx) {
      const bytes = await blobs.get(s.sha256)
      if (!bytes) return null
      // A dataset document (an OSM extract of a whole area) is cut to the venue's own objects.
      const refs = s.kind.startsWith('osm') && s.objectRefs?.length ? s.objectRefs : [s.sourceRef]
      const parts = refs
        .map((ref) =>
          snapshotText(
            { kind: s.kind, contentType: s.contentType, sourceRef: ref, bytes },
            { focus: ctx.focus, maxChars: ctx.maxChars },
          ),
        )
        .filter((t): t is string => !!t)
      return parts.length ? parts.join('\n\n').slice(0, ctx.maxChars) : null
    },
  }
}

const JUDGE_ENV = {
  LLM_JUDGE_DAILY_TOKENS: 'dailyTokenBudget',
  LLM_JUDGE_DAILY_COST_MICROS: 'dailyCostMicros',
  LLM_JUDGE_MAX_VENUES_PER_RUN: 'maxVenuesPerRun',
} as const

/**
 * The judge's budgets from the environment over `base`. With `raw` (the process env), only
 * the variables actually set win; without it, every one does (their parsed defaults included).
 */
export function judgeConfig(
  env: WorkerEnv,
  base: LlmJudgeConfig = DEFAULT_LLM_JUDGE_CONFIG,
  raw?: Record<string, string | undefined>,
): LlmJudgeConfig {
  const out: LlmJudgeConfig = { ...base }
  for (const [name, key] of Object.entries(JUDGE_ENV)) {
    if (!raw || raw[name]?.trim()) out[key] = env[name as keyof typeof JUDGE_ENV]
  }
  return out
}

/** Call spacing and rate-limit handling of the configured provider (its key's limits). */
export function judgePacing(env: WorkerEnv): JudgePacing {
  return {
    ...DEFAULT_JUDGE_PACING,
    minCallIntervalMs: env.LLM_MIN_CALL_INTERVAL_MS,
    maxConsecutiveRateLimits: env.LLM_MAX_CONSECUTIVE_RATE_LIMITS,
  }
}

/** The config store's crawl_verification at each run, with set LLM_JUDGE_* variables on top. */
export function crawlVerificationLive(
  reader: ConfigReader,
  env: WorkerEnv,
  raw: Record<string, string | undefined>,
): () => Promise<CrawlVerificationConfig> {
  return async () => {
    const stored = await reader.get('crawl_verification')
    return { ...stored, judge: judgeConfig(env, stored.judge, raw) }
  }
}

/** A judge run's scope: the scheduled job judges everything due; an operator may narrow it. */
export type JudgeRunScope = {
  /** `job` for the schedule, `cli` for an operator's run. */
  trigger: string
  /** Most venues this run (default: the config's maxVenuesPerRun). */
  limit?: number
  /** Only venues placed in these provinces or cities. */
  areaIds?: readonly string[]
  /** `urgent` (the job's order) or `top` (most evidence first). */
  selection?: JudgeSelection
  /** Receives the run's result (the CLI prints it). */
  onResult?: (r: JudgeRunResult) => void
}

export type CrawlVerificationDeps = {
  db: Database
  blobs: Pick<ContentStore, 'get'>
  model: JudgeModel | null
  /** A fixed config, or a getter read at each run (the config store, ADR 0044). */
  config: CrawlVerificationConfig | (() => Promise<CrawlVerificationConfig>)
  /** Call spacing and rate-limit handling; default none (Anthropic's own limits are high). */
  pacing?: JudgePacing
  /** Waits between calls (tests). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** The venue truth config approved priors are laid over; default: the code's. */
  venueTruth?: () => Promise<VenueTruthConfig>
}

/**
 * The `crawl_verification_judge` handler for one scope. The scheduler runs it under the job's
 * lease, so an operator's run and the scheduled one never overlap.
 */
export function judgeHandler(deps: CrawlVerificationDeps, scope: JudgeRunScope) {
  return async (ctx: JobContext) => {
    const stored = typeof deps.config === 'function' ? await deps.config() : deps.config
    const config = scope.limit ? { ...stored.judge, maxVenuesPerRun: scope.limit } : stored.judge
    const r = await runLlmJudge(
      deps.db,
      JUDGE_ACTOR,
      { model: deps.model, snapshots: storeSnapshotText(deps.blobs) },
      {
        now: ctx.now,
        config,
        trigger: scope.trigger,
        signal: ctx.signal,
        areaIds: scope.areaIds,
        selection: scope.selection,
        pacing: deps.pacing,
        sleep: deps.sleep,
      },
    )
    scope.onResult?.(r)
    ctx.log({ event: 'crawl_verification_judge', ...r })
    const result = counters({
      ...r,
      stopped: r.status === 'stopped' ? 1 : 0,
      notConfigured: r.status === 'not_configured' ? 1 : 0,
    })
    if (r.status === 'failed') throw new JobError(r.errorCode ?? 'judge_failed', result)
    return result
  }
}

/**
 * The judge against the golden set (ADR 0045, section 5) as a `crawl_verification_judge`
 * handler, so it runs under the job's lease: it shares the provider's rate limit and budget
 * with the job. Records nothing for the venues; the report goes to `onReport`.
 */
export function goldenJudgeHandler(
  deps: CrawlVerificationDeps,
  scope: {
    golden: readonly GoldenVenue[]
    limit: number
    onReport: (r: GoldenJudgeReport) => void
  },
) {
  return async (ctx: JobContext) => {
    const stored = typeof deps.config === 'function' ? await deps.config() : deps.config
    const report = await evaluateJudgeOnGolden(
      deps.db,
      JUDGE_ACTOR,
      { model: deps.model, snapshots: storeSnapshotText(deps.blobs) },
      {
        golden: scope.golden,
        limit: scope.limit,
        config: stored.judge,
        pacing: deps.pacing,
        sleep: deps.sleep,
        now: ctx.now,
        signal: ctx.signal,
        trigger: 'golden',
      },
    )
    scope.onReport(report)
    const r = report.run
    ctx.log({ event: 'crawl_verification_golden', ...r })
    const result = counters({ ...r, stopped: r.status === 'stopped' ? 1 : 0 })
    if (r.status === 'failed') throw new JobError(r.errorCode ?? 'judge_failed', result)
    return result
  }
}

/** Reads the golden set file (`packages/core/config/crawl-verification-golden.json`). */
export function parseGoldenSet(json: unknown): GoldenVenue[] {
  const venues = (json as { venues?: unknown })?.venues
  if (!Array.isArray(venues)) throw new Error('golden_set_invalid')
  for (const v of venues as unknown[]) {
    const g = v as Partial<GoldenVenue>
    if (typeof g?.key !== 'string' || !Array.isArray(g.observations) || !Array.isArray(g.labels)) {
      throw new Error('golden_set_invalid')
    }
  }
  return venues as GoldenVenue[]
}

export function crawlVerificationHandlers(deps: CrawlVerificationDeps) {
  const current = async () =>
    typeof deps.config === 'function' ? await deps.config() : deps.config
  return {
    crawl_verification_judge: judgeHandler(deps, { trigger: 'job' }),
    async source_accuracy_refresh(ctx: JobContext) {
      const r = await refreshSourceAccuracy(deps.db, ACCURACY_ACTOR, {
        now: ctx.now(),
        config: (await current()).accuracy,
        base: deps.venueTruth ? await deps.venueTruth() : undefined,
        signal: ctx.signal,
      })
      return { venues: r.venues, comparisons: r.comparisons, rows: r.rows, proposals: r.proposals }
    },
  }
}
