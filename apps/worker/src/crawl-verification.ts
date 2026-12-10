import {
  DEFAULT_LLM_JUDGE_CONFIG,
  DEFAULT_SOURCE_ACCURACY_CONFIG,
  JudgeResponse,
  refreshSourceAccuracy,
  runLlmJudge,
  type ContentStore,
  type Database,
  type JudgeModel,
  type LlmJudgeConfig,
  type SnapshotTextSource,
  type VenueActor,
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

export function judgeConfig(env: WorkerEnv): LlmJudgeConfig {
  return {
    ...DEFAULT_LLM_JUDGE_CONFIG,
    dailyTokenBudget: env.LLM_JUDGE_DAILY_TOKENS,
    dailyCostMicros: env.LLM_JUDGE_DAILY_COST_MICROS,
    maxVenuesPerRun: env.LLM_JUDGE_MAX_VENUES_PER_RUN,
  }
}

export function crawlVerificationHandlers(deps: {
  db: Database
  blobs: Pick<ContentStore, 'get'>
  model: JudgeModel | null
  config: LlmJudgeConfig
}) {
  return {
    async crawl_verification_judge(ctx: JobContext) {
      const r = await runLlmJudge(
        deps.db,
        JUDGE_ACTOR,
        { model: deps.model, snapshots: storeSnapshotText(deps.blobs) },
        { now: ctx.now, config: deps.config, trigger: 'job', signal: ctx.signal },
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
        config: DEFAULT_SOURCE_ACCURACY_CONFIG,
        signal: ctx.signal,
      })
      return { venues: r.venues, comparisons: r.comparisons, rows: r.rows, proposals: r.proposals }
    },
  }
}
