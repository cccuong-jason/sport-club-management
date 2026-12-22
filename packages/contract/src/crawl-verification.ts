import { z } from 'zod'
import { IsoDate } from './common'
import { sourceKind } from './venue-ingest'

/*
 * Crawl-only verification (ADR 0045): per-field corroboration verdicts, the LLM judge's
 * answers, run log and daily budget, per-source accuracy over time and the prior changes an
 * operator approves or rejects. Operator token only. No verdict says "confirmed": the
 * strongest is `corroborated` (two independent source families agree).
 */

const Instant = z.iso.datetime({ offset: true })
const Count = z.number().int().nonnegative()
const Ratio = z.number().min(0).max(1)

export const VerifiedField = z.enum([
  'existence',
  'status',
  'name',
  'location',
  'phone',
  'pitch_types',
  'price',
  'opening_hours',
  'sport',
])
export type VerifiedField = z.infer<typeof VerifiedField>

export const FieldVerdictKind = z.enum(['corroborated', 'single_source', 'conflicting', 'stale'])
export type FieldVerdictKind = z.infer<typeof FieldVerdictKind>

export const JudgeAnswerKind = z.enum([
  'supported',
  'contradicted',
  'outdated',
  'not_enough_evidence',
])
export type JudgeAnswerKind = z.infer<typeof JudgeAnswerKind>

export const EvidenceRefView = z.object({
  observationId: z.uuid(),
  source: sourceKind,
  /** Observations of one family are one witness (a site and its mirrors, one OSM object). */
  family: z.string(),
  value: z.unknown(),
  observedAt: Instant,
  role: z.enum(['support', 'rival', 'stale']),
})

export const JudgeOverlayView = z.object({
  assessment: JudgeAnswerKind,
  value: z.unknown(),
  confidence: z.number().min(0).max(1).nullable(),
  observationId: z.string(),
  at: Instant,
})

export const FieldVerdictView = z.object({
  field: VerifiedField,
  factKey: z.string(),
  verdict: FieldVerdictKind,
  /** The leading value; null for existence. */
  value: z.unknown(),
  /** Independent source families behind the leading value. */
  families: Count,
  rivalFamilies: Count,
  newestAt: Instant.nullable(),
  evidence: z.array(EvidenceRefView),
  /** The judge's latest accepted answer on the leading value, if any. */
  judge: JudgeOverlayView.nullable(),
  ruleVersion: z.string(),
  computedAt: Instant,
})

export const JudgeQuoteView = z.object({ snapshotKey: z.string(), text: z.string() })

export const JudgementView = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  field: z.string(),
  factKey: z.string(),
  answer: JudgeAnswerKind.nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  candidateObservationId: z.uuid().nullable(),
  /** Verbatim quotes, each checked to be an exact substring of the snapshot's text. */
  quotes: z.array(JudgeQuoteView),
  accepted: z.boolean(),
  rejectionReason: z.string().nullable(),
  /** The `llm_assessment` observation an accepted answer became. */
  observationId: z.uuid().nullable(),
  createdAt: Instant,
})

export const VenueVerdictsParams = z.object({ id: z.uuid() })

export const VenueVerdicts = z.object({
  /** The canonical venue (a merged id answers for the venue it was merged into). */
  venueId: z.uuid(),
  status: z.string(),
  verdicts: z.array(FieldVerdictView),
  judgements: z.array(JudgementView),
})
export type VenueVerdicts = z.infer<typeof VenueVerdicts>

export const VerdictDistribution = z.object({
  items: z.array(
    z.object({ field: VerifiedField, verdict: FieldVerdictKind, facts: Count, venues: Count }),
  ),
})

export const JudgeRunStatus = z.enum([
  'running',
  'succeeded',
  'stopped',
  'failed',
  'not_configured',
])

export const JudgeRunView = z.object({
  id: z.uuid(),
  status: JudgeRunStatus,
  /** budget_tokens, budget_cost, deadline, lease_lost. */
  stopReason: z.string().nullable(),
  /** llm_not_configured, llm_auth, … */
  errorCode: z.string().nullable(),
  provider: z.string(),
  model: z.string(),
  promptVersion: z.string(),
  trigger: z.string(),
  venuesConsidered: Count,
  calls: Count,
  cacheHits: Count,
  accepted: Count,
  rejected: Count,
  inputTokens: Count,
  outputTokens: Count,
  /** Estimated cost in millionths of a US dollar (list prices). */
  costMicros: Count,
  startedAt: Instant,
  finishedAt: Instant.nullable(),
})

const Cursor = z.uuid()
const Limit = z.coerce.number().int().min(1).max(200).optional()

export const JudgeRunQuery = z.object({ cursor: Cursor.optional(), limit: Limit })
export const JudgeRunList = z.object({
  items: z.array(JudgeRunView),
  nextCursor: Cursor.nullable(),
})

export const JudgeBudget = z.object({
  /** The local day (Asia/Ho_Chi_Minh) the budget is counted on. */
  day: IsoDate,
  timezone: z.string(),
  tokensUsed: Count,
  tokenLimit: Count,
  costMicrosUsed: Count,
  costMicrosLimit: Count,
  calls: Count,
  exhausted: z.boolean(),
})

export const AccuracyLevel = z.enum(['kind', 'family'])

export const SourceAccuracyQuery = z.object({
  level: AccuracyLevel.optional(),
  subject: z.string().max(200).optional(),
  field: VerifiedField.optional(),
  from: IsoDate.optional(),
  limit: z.coerce.number().int().min(1).max(2000).optional(),
})

export const SourceAccuracyPoint = z.object({
  /** Monday of the week (local). */
  periodStart: IsoDate,
  level: AccuracyLevel,
  /** A source kind, or a source family (e.g. a host). */
  subject: z.string(),
  sourceKind: sourceKind,
  field: z.string(),
  agree: Count,
  disagree: Count,
  precision: Ratio.nullable(),
  methodVersion: z.string(),
  computedAt: Instant,
})

export const SourceAccuracyList = z.object({ items: z.array(SourceAccuracyPoint) })

export const PriorProposalStatus = z.enum(['pending', 'approved', 'rejected', 'superseded'])

export const PriorProposalView = z.object({
  id: z.uuid(),
  sourceKind: sourceKind,
  field: z.string(),
  currentPrior: Ratio,
  proposedPrior: Ratio,
  precision: Ratio,
  samples: Count,
  periodStart: IsoDate,
  methodVersion: z.string(),
  createdAt: Instant,
  status: PriorProposalStatus,
  decidedBy: z.string().nullable(),
  decidedAt: Instant.nullable(),
  note: z.string().nullable(),
})

export const PriorProposalQuery = z.object({
  status: PriorProposalStatus.optional(),
  cursor: Cursor.optional(),
  limit: Limit,
})

export const PriorProposalList = z.object({
  items: z.array(PriorProposalView),
  nextCursor: Cursor.nullable(),
})

export const PriorProposalParams = z.object({ id: z.uuid() })

export const PriorDecisionBody = z.object({ note: z.string().trim().max(500).optional() })
