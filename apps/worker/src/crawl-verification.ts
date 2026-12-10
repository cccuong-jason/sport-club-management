import {
  DEFAULT_LLM_JUDGE_CONFIG,
  JudgeResponse,
  refreshSourceAccuracy,
  runLlmJudge,
  type ConfigReader,
  type ContentStore,
  type CrawlVerificationConfig,
  type Database,
  type JudgeModel,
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

export function crawlVerificationHandlers(deps: {
  db: Database
  blobs: Pick<ContentStore, 'get'>
  model: JudgeModel | null
  /** A fixed config, or a getter read at each run (the config store, ADR 0044). */
  config: CrawlVerificationConfig | (() => Promise<CrawlVerificationConfig>)
  /** The venue truth config approved priors are laid over; default: the code's. */
  venueTruth?: () => Promise<VenueTruthConfig>
}) {
  const current = async () =>
    typeof deps.config === 'function' ? await deps.config() : deps.config
  return {
    async crawl_verification_judge(ctx: JobContext) {
      const r = await runLlmJudge(
        deps.db,
        JUDGE_ACTOR,
        { model: deps.model, snapshots: storeSnapshotText(deps.blobs) },
        { now: ctx.now, config: (await current()).judge, trigger: 'job', signal: ctx.signal },
      )
      ctx.log({ event: 'crawl_verification_judge', ...r })
      const result = counters({
        ...r,
        stopped: r.status === 'stopped' ? 1 : 0,
        notConfigured: r.status === 'not_configured' ? 1 : 0,
      })
      if (r.status === 'failed') throw new JobError(r.errorCode ?? 'judge_failed', result)
      return result
    },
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
