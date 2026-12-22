import { localDay, type Database } from '@scm/core'
import { reserveApiCall, settleApiCall } from '@scm/core/crawler'
import {
  anthropicExtractor,
  llmExtractor,
  openAiCompatibleProvider,
  type ApiMeter,
  type CrawlStore,
  type Extractor,
} from '@scm/crawler'
import { extractionConfigured, type WorkerEnv } from './env'

/* The paid parts of a crawl (ADR 0058): the model that reads pages, and Exa's spending caps. */

/** The configured LLM extractor, or null: the rules extractor reads the pages then. */
export function extractorFromEnv(
  env: WorkerEnv,
  opts: { fetch?: typeof fetch } = {},
): Extractor | null {
  if (!extractionConfigured(env)) return null
  const common = {
    prompt: env.CRAWL_EXTRACTION_PROMPT,
    maxOutputTokens: env.LLM_EXTRACTION_MAX_OUTPUT_TOKENS,
  }
  if (env.LLM_EXTRACTION_PROVIDER === 'anthropic') {
    return anthropicExtractor({
      ...common,
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL,
      effort: env.LLM_EXTRACTION_EFFORT,
      fetch: opts.fetch,
    })
  }
  return llmExtractor({
    ...common,
    provider: openAiCompatibleProvider({
      baseUrl: env.LLM_BASE_URL,
      apiKey: env.LLM_API_KEY,
      model: env.LLM_EXTRACTION_MODEL ?? env.LLM_MODEL,
      jsonMode: env.LLM_JSON_MODE,
      fetch: opts.fetch,
    }),
  })
}

/**
 * Exa calls against the caps in crawl_api_usage. What a call cost is added to the run's
 * reasons as `exa_requests` and `exa_cost_micros`, so the run log shows the spending.
 */
export function exaMeter(
  db: Database,
  store: Pick<CrawlStore, 'bump'>,
  env: Pick<WorkerEnv, 'EXA_MAX_REQUESTS_PER_RUN' | 'EXA_DAILY_COST_MICROS'>,
  now: () => Date = () => new Date(),
): ApiMeter {
  const caps = {
    maxRequestsPerRun: env.EXA_MAX_REQUESTS_PER_RUN,
    dailyCostMicros: env.EXA_DAILY_COST_MICROS,
  }
  return {
    async reserve(runId, costMicros) {
      // The day the call was made on, also when it is settled after midnight.
      const call = { provider: 'exa', day: localDay(now(), 'Asia/Ho_Chi_Minh'), runId, costMicros }
      const answer = await reserveApiCall(db, call, caps)
      if (answer !== 'ok') return { ok: false, code: answer }
      let settled = false
      return {
        ok: true,
        async settle(actual) {
          if (settled) return
          settled = true
          await settleApiCall(db, call, actual)
          await store.bump(runId, { reasons: { exa_requests: 1, exa_cost_micros: actual } })
        },
      }
    },
  }
}
