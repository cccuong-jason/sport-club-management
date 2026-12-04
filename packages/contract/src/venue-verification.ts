import { z } from 'zod'
import {
  e164Phone,
  observationField,
  pitchType,
  priceValue,
  venueOperatingStatus,
} from './venue-ingest'
import { JsonValue, VenueSlug, VenueStatus, VerificationTask } from './venues'

/*
 * Remote venue verification (ADR 0028): operator inquiries to the venue (Zalo, SMS or a
 * logged phone call), owner claims with a one-time code, and player reports. Everything
 * here returns codes and params, never sentences: message text lives in the messages
 * catalogs (templates) and in the provider's approved templates (Zalo ZNS).
 */

const isoTime = z.iso.datetime({ offset: true })

// ---------------------------------------------------------------------------
// Enums (single source of truth; the database mirrors them as text + CHECK)

/** How an inquiry reaches the venue. `phone_call_log` is an operator's manual call. */
export const InquiryChannel = z.enum(['zalo', 'sms', 'phone_call_log'])
export type InquiryChannel = z.infer<typeof InquiryChannel>

/** Channels a messenger can send on (a phone call is logged, not sent). */
export const MessageChannel = z.enum(['zalo', 'sms'])
export type MessageChannel = z.infer<typeof MessageChannel>

/**
 * Inquiry lifecycle:
 * - draft: created, not sent yet.
 * - sent: delivered to the provider; waiting for a reply until `replyDueAt`.
 * - replied: a reply arrived and is waiting to be interpreted (or for an operator).
 * - no_reply: the reply deadline passed (a late reply may still arrive).
 * - wrong_number: the number does not belong to the venue (or cannot receive messages).
 * - closed_confirmed: finished; the answers are recorded as observations.
 * - cancelled: withdrawn by the operator before any answer was recorded (ADR 0032: the
 *   owner closes an agent conversation, or discards its opener).
 */
export const InquiryStatus = z.enum([
  'draft',
  'sent',
  'replied',
  'no_reply',
  'wrong_number',
  'closed_confirmed',
  'cancelled',
])
export type InquiryStatus = z.infer<typeof InquiryStatus>

/**
 * Versioned question templates. The text lives in messages (`VenueInquiry.*`) and ZNS.
 * `venue_agent_conversation` is a multi-turn conversation of the inquiry agent (ADR 0032):
 * its text comes from the agent's message catalog, and the version is the catalog version.
 */
export const InquiryTemplateId = z.enum([
  'venue_confirm_details',
  'venue_confirm_status',
  'venue_agent_conversation',
])
export type InquiryTemplateId = z.infer<typeof InquiryTemplateId>

/** Structured answers a provider can send back (quick-reply buttons). */
export const InquiryQuickReply = z.enum([
  'confirm_open',
  'closed',
  'temporarily_closed',
  'wrong_number',
])
export type InquiryQuickReply = z.infer<typeof InquiryQuickReply>

/** What an operator records for an inquiry or a manual call. */
export const InquiryOutcome = z.enum(['answered', 'wrong_number', 'no_reply'])
export type InquiryOutcome = z.infer<typeof InquiryOutcome>

export const VerificationEventKind = z.enum([
  // inquiries
  'inquiry_created',
  'inquiry_sent',
  'inquiry_send_failed',
  'inquiry_reply_received',
  'inquiry_reply_interpreted',
  'inquiry_outcome_recorded',
  'inquiry_timed_out',
  // claims
  'claim_requested',
  'claim_code_issued',
  'claim_code_sent',
  'claim_code_send_failed',
  'claim_code_rejected',
  'claim_verified',
  'claim_conflict',
  'claim_approved',
  'claim_rejected',
  'claim_revoked',
  'claim_expired',
  'claim_owner_edit',
  // reports
  'report_created',
  'report_held',
  'report_applied',
  'report_dismissed',
  'report_resolved',
])
export type VerificationEventKind = z.infer<typeof VerificationEventKind>

export const VenueClaimStatus = z.enum([
  'pending_code',
  'verified',
  'under_review',
  'rejected',
  'revoked',
  'expired',
])
export type VenueClaimStatus = z.infer<typeof VenueClaimStatus>

export const ClaimDecision = z.enum(['approve', 'reject'])
export type ClaimDecision = z.infer<typeof ClaimDecision>

export const ClaimDecisionReason = z.enum([
  'contact_confirmed',
  'documents_checked',
  'conflict_resolved',
  'insufficient_evidence',
  'fraud_suspected',
  'other',
])
export type ClaimDecisionReason = z.infer<typeof ClaimDecisionReason>

export const ClaimRevokeReason = z.enum([
  'owner_request',
  'ownership_changed',
  'fraud',
  'venue_closed',
  'conflict_resolved',
  'other',
])
export type ClaimRevokeReason = z.infer<typeof ClaimRevokeReason>

export const VenueReportKind = z.enum(['closed', 'wrong_price', 'wrong_phone', 'wrong_pitch_type'])
export type VenueReportKind = z.infer<typeof VenueReportKind>

/**
 * - applied: became a (low-weight) observation right away, or nothing to apply.
 * - pending_review: held for an operator (burst of new accounts, unreliable reporter).
 * - dismissed: an operator rejected it.
 */
export const VenueReportStatus = z.enum(['applied', 'pending_review', 'dismissed'])
export type VenueReportStatus = z.infer<typeof VenueReportStatus>

export const VenueReportHoldReason = z.enum(['burst', 'low_reliability'])
export type VenueReportHoldReason = z.infer<typeof VenueReportHoldReason>

/** Later ground truth (an answered inquiry, an operator) agreed or disagreed with a report. */
export const VenueReportOutcome = z.enum(['confirmed', 'refuted'])
export type VenueReportOutcome = z.infer<typeof VenueReportOutcome>

export const ReportDecision = z.enum(['apply', 'dismiss'])
export type ReportDecision = z.infer<typeof ReportDecision>

/** Specific refusal codes of this domain (the `code` of a problem response). */
export const VenueVerificationProblemCode = z.enum([
  'no_contact_for_channel',
  'inquiry_active_exists',
  'inquiry_invalid_transition',
  'template_not_for_channel',
  'messenger_not_configured',
  'messenger_unavailable',
  'claims_not_configured',
  'claim_active_exists',
  'claim_rate_limited',
  'claim_not_pending',
  'claim_code_invalid',
  'claim_code_expired',
  'claim_attempts_exhausted',
  'claim_not_verified',
  'claim_not_reviewable',
  'claim_not_revocable',
  'report_rate_limited',
  'report_duplicate',
  'report_not_reviewable',
  // inquiry agent (ADR 0032)
  'venue_do_not_contact',
  'agent_draft_not_pending',
  'agent_conversation_not_open',
])
export type VenueVerificationProblemCode = z.infer<typeof VenueVerificationProblemCode>

// ---------------------------------------------------------------------------
// Shared pieces

const TemplateParams = z.record(
  z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/),
  z.union([z.string().max(300), z.number().finite()]),
)

/** One answered fact. `value` has the ingest shape for `field` (validated server-side). */
export const FactAnswer = z.object({
  field: observationField,
  value: JsonValue,
})
export type FactAnswer = z.infer<typeof FactAnswer>

export const VerificationEvent = z.object({
  id: z.uuid(),
  kind: VerificationEventKind,
  statusFrom: z.string().nullable(),
  statusTo: z.string().nullable(),
  actor: z.string(),
  occurredAt: isoTime,
  /** Codes and params only (reply text for inquiry replies). Never a code or a secret. */
  payload: z.record(z.string(), JsonValue),
})
export type VerificationEvent = z.infer<typeof VerificationEvent>

// ---------------------------------------------------------------------------
// Inquiries (operator API)

export const VenueInquiry = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  venueSlug: VenueSlug,
  venueName: z.string(),
  taskId: z.uuid().nullable(),
  channel: InquiryChannel,
  templateId: InquiryTemplateId.nullable(),
  templateVersion: z.number().int().positive().nullable(),
  params: TemplateParams,
  status: InquiryStatus,
  attempt: z.number().int().positive(),
  /** The venue's listed contact the inquiry went to (public business contact, ADR 0015). */
  recipient: e164Phone.nullable(),
  sentAt: isoTime.nullable(),
  replyDueAt: isoTime.nullable(),
  repliedAt: isoTime.nullable(),
  closedAt: isoTime.nullable(),
  nextAttemptAt: isoTime.nullable(),
  createdBy: z.string(),
  createdAt: isoTime,
})
export type VenueInquiry = z.infer<typeof VenueInquiry>

export const VenueInquiryDetail = VenueInquiry.extend({
  events: z.array(VerificationEvent),
  /** Observations recorded from this inquiry (field and value). */
  evidence: z.array(
    z.object({ observationId: z.uuid(), field: observationField, value: JsonValue }),
  ),
})
export type VenueInquiryDetail = z.infer<typeof VenueInquiryDetail>

export const InquiryIdParams = z.object({ inquiryId: z.uuid() })

export const InquiryListQuery = z.object({
  status: InquiryStatus.optional(),
  venueSlug: VenueSlug.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type InquiryListQuery = z.infer<typeof InquiryListQuery>

export const InquiryList = z.object({ items: z.array(VenueInquiry) })

export const CreateInquiryInput = z.object({
  venueSlug: VenueSlug,
  channel: MessageChannel,
  /** Agent conversations are started by the agent (ADR 0032), not by this route. */
  templateId: InquiryTemplateId.exclude(['venue_agent_conversation']).default(
    'venue_confirm_details',
  ),
  /** Send right away (default) or keep it as a draft. */
  send: z.boolean().default(true),
})
export type CreateInquiryInput = z.infer<typeof CreateInquiryInput>

export const RecordInquiryOutcomeInput = z
  .object({
    outcome: InquiryOutcome,
    /** When the venue answered; defaults to now. */
    answeredAt: isoTime.optional(),
    answers: z.array(FactAnswer).max(50).default([]),
  })
  .refine((v) => v.outcome !== 'answered' || v.answers.length > 0, {
    message: 'An answered inquiry needs at least one answer',
    path: ['answers'],
  })
  .refine((v) => v.outcome === 'answered' || v.answers.length === 0, {
    message: 'Only an answered inquiry carries answers',
    path: ['answers'],
  })
export type RecordInquiryOutcomeInput = z.infer<typeof RecordInquiryOutcomeInput>

export const LogInquiryCallInput = z
  .object({
    venueSlug: VenueSlug,
    outcome: InquiryOutcome,
    /** The number dialled; defaults to the venue's listed phone. */
    recipient: e164Phone.optional(),
    calledAt: isoTime.optional(),
    answers: z.array(FactAnswer).max(50).default([]),
  })
  .refine((v) => v.outcome !== 'answered' || v.answers.length > 0, {
    message: 'An answered call needs at least one answer',
    path: ['answers'],
  })
  .refine((v) => v.outcome === 'answered' || v.answers.length === 0, {
    message: 'Only an answered call carries answers',
    path: ['answers'],
  })
export type LogInquiryCallInput = z.infer<typeof LogInquiryCallInput>

/** Inbound reply from a messaging provider (service token; a provider webhook adapter later). */
export const InboundInquiryReply = z
  .object({
    channel: MessageChannel,
    /** The provider's id of the reply message: replays are ignored. */
    providerReplyId: z.string().trim().min(1).max(200),
    /** The provider's id of our message, when the provider threads replies. */
    inReplyTo: z.string().trim().min(1).max(200).optional(),
    from: e164Phone,
    text: z.string().max(4000).default(''),
    quickReply: InquiryQuickReply.optional(),
    receivedAt: isoTime,
  })
  .refine((v) => v.text.trim().length > 0 || v.quickReply !== undefined, {
    message: 'A reply needs text or a quick reply',
    path: ['text'],
  })
export type InboundInquiryReply = z.infer<typeof InboundInquiryReply>

export const InboundReplyResult = z.object({
  /** recorded: new reply; duplicate: seen before; unmatched: no inquiry to that number. */
  status: z.enum(['recorded', 'duplicate', 'unmatched']),
  inquiryId: z.uuid().nullable(),
})
export type InboundReplyResult = z.infer<typeof InboundReplyResult>

// ---------------------------------------------------------------------------
// Verify queue page (operator API)

export const VerifyQueueQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type VerifyQueueQuery = z.infer<typeof VerifyQueueQuery>

export const VerifyQueueItem = z.object({
  task: VerificationTask,
  venue: z.object({
    status: VenueStatus,
    confidence: z.number().min(0).max(1),
    demandWeight: z.number().positive(),
    lastVerifiedAt: isoTime.nullable(),
    conflictingFacts: z.number().int().nonnegative(),
    hasPhone: z.boolean(),
    hasZalo: z.boolean(),
    phoneUnreachableCount: z.number().int().nonnegative(),
  }),
  activeInquiry: z
    .object({
      id: z.uuid(),
      status: InquiryStatus,
      channel: InquiryChannel,
      attempt: z.number().int(),
    })
    .nullable(),
  openReports: z.number().int().nonnegative(),
  pendingClaims: z.number().int().nonnegative(),
})
export type VerifyQueueItem = z.infer<typeof VerifyQueueItem>

export const VerifyQueuePage = z.object({
  counts: z.object({
    tasksOpen: z.number().int().nonnegative(),
    inquiriesAwaitingReply: z.number().int().nonnegative(),
    repliesToReview: z.number().int().nonnegative(),
    claimsUnderReview: z.number().int().nonnegative(),
    reportsPendingReview: z.number().int().nonnegative(),
  }),
  items: z.array(VerifyQueueItem),
})
export type VerifyQueuePage = z.infer<typeof VerifyQueuePage>

// ---------------------------------------------------------------------------
// Owner claims

/** What the claimant sees: the destination is masked (they may not own it yet). */
export const VenueClaim = z.object({
  id: z.uuid(),
  venueId: z.uuid(),
  venueSlug: VenueSlug,
  venueName: z.string(),
  status: VenueClaimStatus,
  channel: MessageChannel,
  /** e.g. "+84*******678". */
  destinationMasked: z.string(),
  codeExpiresAt: isoTime.nullable(),
  attemptsLeft: z.number().int().nonnegative(),
  codesLeft: z.number().int().nonnegative(),
  verifiedAt: isoTime.nullable(),
  createdAt: isoTime,
})
export type VenueClaim = z.infer<typeof VenueClaim>

export const VenueClaimList = z.object({ items: z.array(VenueClaim) })

/**
 * Claim codes go by SMS to the venue's listed mobile number (ADR 0030); Zalo is no longer
 * used for codes. `channel` stays in the body for compatibility and must be `sms`.
 */
export const ClaimCodeChannel = z.literal('sms')
export const RequestClaimInput = z.object({ channel: ClaimCodeChannel.default('sms') })
export type RequestClaimInput = z.infer<typeof RequestClaimInput>

export const VerifyClaimInput = z.object({ code: z.string().regex(/^\d{6}$/, 'Expected 6 digits') })
export type VerifyClaimInput = z.infer<typeof VerifyClaimInput>

export const ClaimIdParams = z.object({ claimId: z.uuid() })

export const OwnerEditInput = z.object({
  answers: z.array(FactAnswer).min(1).max(50),
})
export type OwnerEditInput = z.infer<typeof OwnerEditInput>

export const OwnerEditResult = z.object({ insertedObservations: z.number().int().nonnegative() })

/** Operator view of a claim: claimant id and name only (no email or phone). */
export const VenueClaimReview = VenueClaim.extend({
  claimant: z.object({ userId: z.uuid(), name: z.string() }),
  /** Other active claims on the same venue. */
  competing: z.array(
    z.object({
      id: z.uuid(),
      status: VenueClaimStatus,
      userId: z.uuid(),
      verifiedAt: isoTime.nullable(),
    }),
  ),
})
export type VenueClaimReview = z.infer<typeof VenueClaimReview>

export const VenueClaimReviewList = z.object({ items: z.array(VenueClaimReview) })

export const ClaimReviewQuery = z.object({
  status: VenueClaimStatus.default('under_review'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type ClaimReviewQuery = z.infer<typeof ClaimReviewQuery>

export const ClaimDecisionInput = z.object({ decision: ClaimDecision, reason: ClaimDecisionReason })
export type ClaimDecisionInput = z.infer<typeof ClaimDecisionInput>

export const RevokeClaimInput = z.object({ reason: ClaimRevokeReason })
export type RevokeClaimInput = z.infer<typeof RevokeClaimInput>

// ---------------------------------------------------------------------------
// Player reports

const photoUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(2048)

const reportBase = { photoUrl: photoUrl.nullish() }

/** What a player says is wrong, with an optional correction in the ingest shape. */
export const CreateReportInput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('closed'),
    proposed: venueOperatingStatus.exclude(['open']).default('closed'),
    ...reportBase,
  }),
  z.object({ kind: z.literal('wrong_price'), proposed: priceValue.nullish(), ...reportBase }),
  z.object({ kind: z.literal('wrong_phone'), proposed: e164Phone.nullish(), ...reportBase }),
  z.object({
    kind: z.literal('wrong_pitch_type'),
    proposed: z.array(pitchType).min(1).max(4).nullish(),
    ...reportBase,
  }),
])
export type CreateReportInput = z.infer<typeof CreateReportInput>

/** What the reporter sees about their own report. */
export const VenueReport = z.object({
  id: z.uuid(),
  venueSlug: VenueSlug,
  kind: VenueReportKind,
  status: VenueReportStatus,
  createdAt: isoTime,
})
export type VenueReport = z.infer<typeof VenueReport>

/** Operator view: the anti-abuse inputs behind the decision. */
export const VenueReportReview = VenueReport.extend({
  venueId: z.uuid(),
  reporterUserId: z.uuid().nullable(),
  proposed: JsonValue.nullable(),
  photoUrl: z.string().nullable(),
  weight: z.number().min(0).max(1),
  accountAgeDays: z.number().nonnegative(),
  reliability: z.number().min(0).max(1),
  holdReason: VenueReportHoldReason.nullable(),
  outcome: VenueReportOutcome.nullable(),
})
export type VenueReportReview = z.infer<typeof VenueReportReview>

export const VenueReportReviewList = z.object({ items: z.array(VenueReportReview) })

export const ReportReviewQuery = z.object({
  status: VenueReportStatus.default('pending_review'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type ReportReviewQuery = z.infer<typeof ReportReviewQuery>

export const ReportIdParams = z.object({ reportId: z.uuid() })

export const ReportDecisionInput = z.object({ decision: ReportDecision })
export type ReportDecisionInput = z.infer<typeof ReportDecisionInput>

/** `Idempotency-Key` header of report creation: a replay returns the same report. */
export const IdempotencyKey = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_.:-]{8,128}$/, 'Expected 8-128 characters [A-Za-z0-9_.:-]')
