import { z } from 'zod'

/*
 * Tunables of crawl-only verification (ADR 0045): the LLM judge and per-source accuracy.
 * A Zod schema plus a defaults constant, so the configuration registry can validate
 * overrides (the corroboration rule's own numbers are `CorroborationConfig`, in venue truth).
 */

const fraction = z.number().min(0).max(1)

/** Price of a model, in micro-dollars per million tokens. */
export const ModelPrice = z.object({
  inputPerMTokMicros: z.number().int().nonnegative(),
  outputPerMTokMicros: z.number().int().nonnegative(),
})
export type ModelPrice = z.infer<typeof ModelPrice>

export const LlmJudgeConfig = z.object({
  /** Fields the judge is asked about (location cannot be read from text). */
  fields: z.array(
    z.enum(['status', 'name', 'phone', 'pitch_types', 'price', 'opening_hours', 'sport']),
  ),
  maxVenuesPerRun: z.number().int().min(1).max(10_000),
  maxQuestionsPerVenue: z.number().int().min(1).max(40),
  maxCandidatesPerQuestion: z.number().int().min(1).max(10),
  maxSnapshotsPerVenue: z.number().int().min(1).max(10),
  /** Text sent per snapshot, after the personal-data filter. */
  maxSnapshotChars: z.number().int().min(500).max(50_000),
  /** A quote shorter than this proves nothing. */
  minQuoteChars: z.number().int().min(1).max(200),
  /** Answers below this confidence are rejected. */
  minConfidence: fraction,
  maxOutputTokens: z.number().int().min(256).max(32_000),
  /** Hard stops per local day (Asia/Ho_Chi_Minh), reserved before each call. */
  dailyTokenBudget: z.number().int().min(0),
  dailyCostMicros: z.number().int().min(0),
  /**
   * Prices by model id; unknown models use `fallbackPrice`, so the cost stop still holds.
   * An OpenRouter free variant (id ending in `:free`) costs nothing unless listed here: the
   * token budget is then the stop that counts.
   */
  prices: z.record(z.string(), ModelPrice),
  fallbackPrice: ModelPrice,
  timezone: z.string().min(1),
})
export type LlmJudgeConfig = z.infer<typeof LlmJudgeConfig>

export const SourceAccuracyConfig = z.object({
  fields: z.array(
    z.enum([
      'status',
      'name',
      'location',
      'phone',
      'pitch_types',
      'price',
      'opening_hours',
      'sport',
    ]),
  ),
  /** First-hand sources: one of them alone is a reference fact. */
  referenceSources: z.array(z.string()),
  /** Kinds never proposed a new prior (owner decisions, derived sources). */
  fixedPriorSources: z.array(z.string()),
  /** Comparisons a kind needs in a field before a prior change is proposed. */
  minSamples: z.number().int().min(1),
  /** Pseudo-count of the current prior in the shrunk estimate. */
  shrinkage: z.number().min(0),
  /** Largest change of one proposal (bounded steps). */
  maxStep: z.number().min(0.001).max(0.5),
  /** Smaller changes are not proposed. */
  minChange: z.number().min(0).max(0.5),
  minPrior: fraction,
  maxPrior: fraction,
  methodVersion: z.string().min(1).max(40),
  timezone: z.string().min(1),
})
export type SourceAccuracyConfig = z.infer<typeof SourceAccuracyConfig>

export const CrawlVerificationConfig = z.object({
  judge: LlmJudgeConfig,
  accuracy: SourceAccuracyConfig,
})
export type CrawlVerificationConfig = z.infer<typeof CrawlVerificationConfig>

const usd = (dollars: number) => Math.round(dollars * 1_000_000)

export const DEFAULT_LLM_JUDGE_CONFIG: LlmJudgeConfig = {
  fields: ['status', 'name', 'phone', 'pitch_types', 'price', 'opening_hours', 'sport'],
  maxVenuesPerRun: 200,
  maxQuestionsPerVenue: 12,
  maxCandidatesPerQuestion: 4,
  maxSnapshotsPerVenue: 4,
  maxSnapshotChars: 6_000,
  minQuoteChars: 8,
  minConfidence: 0.5,
  maxOutputTokens: 2_048,
  dailyTokenBudget: 400_000,
  dailyCostMicros: usd(0.5),
  prices: {
    // Anthropic list prices, prompts up to 100K tokens (claude-api reference, 2026-11).
    'claude-haiku-5-5': { inputPerMTokMicros: usd(0.1), outputPerMTokMicros: usd(0.5) },
    'claude-sonnet-5-5': { inputPerMTokMicros: usd(2), outputPerMTokMicros: usd(10) },
    'claude-opus-5-5': { inputPerMTokMicros: usd(4), outputPerMTokMicros: usd(20) },
    'claude-opus-5-6': { inputPerMTokMicros: usd(4), outputPerMTokMicros: usd(20) },
  },
  // Deliberately high for an unknown model: the budget errs on the side of stopping.
  fallbackPrice: { inputPerMTokMicros: usd(5), outputPerMTokMicros: usd(25) },
  timezone: 'Asia/Ho_Chi_Minh',
}

export const DEFAULT_SOURCE_ACCURACY_CONFIG: SourceAccuracyConfig = {
  fields: ['status', 'name', 'location', 'phone', 'pitch_types', 'price', 'opening_hours', 'sport'],
  referenceSources: [
    'player_checkin',
    'owner',
    'operator',
    'operator_inquiry',
    'zalo_inquiry',
    'player_report',
  ],
  fixedPriorSources: [
    'player_checkin',
    'owner',
    'operator',
    'operator_inquiry',
    'zalo_inquiry',
    'player_report',
    'geocoder',
    'llm_assessment',
  ],
  minSamples: 30,
  shrinkage: 20,
  maxStep: 0.05,
  minChange: 0.01,
  minPrior: 0.05,
  maxPrior: 0.95,
  methodVersion: 'loo-v1',
  timezone: 'Asia/Ho_Chi_Minh',
}

export const DEFAULT_CRAWL_VERIFICATION_CONFIG: CrawlVerificationConfig = {
  judge: DEFAULT_LLM_JUDGE_CONFIG,
  accuracy: DEFAULT_SOURCE_ACCURACY_CONFIG,
}

/** Local calendar day (YYYY-MM-DD) of an instant in a time zone. */
export function localDay(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/** Monday (YYYY-MM-DD) of the local week of an instant. */
export function localWeekStart(at: Date, timezone: string): string {
  const day = localDay(at, timezone)
  const d = new Date(`${day}T00:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7
  return new Date(d.getTime() - dow * 86_400_000).toISOString().slice(0, 10)
}

/** Price of an OpenRouter free model variant (`vendor/model:free`). */
export const FREE_MODEL_PRICE: ModelPrice = { inputPerMTokMicros: 0, outputPerMTokMicros: 0 }

/** OpenRouter's free variants carry the `:free` suffix; they are rate-limited, not billed. */
export const isFreeModel = (model: string): boolean => /:free$/.test(model.trim())

/** The price of a model: listed, else free for a `:free` variant, else the fallback. */
export function modelPrice(
  cfg: Pick<LlmJudgeConfig, 'prices' | 'fallbackPrice'>,
  model: string,
): ModelPrice {
  return cfg.prices[model] ?? (isFreeModel(model) ? FREE_MODEL_PRICE : cfg.fallbackPrice)
}

/** Cost of a call in micro-dollars, rounded up. */
export function costMicros(
  cfg: Pick<LlmJudgeConfig, 'prices' | 'fallbackPrice'>,
  model: string,
  usage: { inputTokens: number; outputTokens: number },
): number {
  const p = modelPrice(cfg, model)
  return Math.ceil(
    (usage.inputTokens * p.inputPerMTokMicros + usage.outputTokens * p.outputPerMTokMicros) /
      1_000_000,
  )
}
