import {
  observationInput,
  type CreateInquiryInput,
  type InboundInquiryReply,
  type InboundReplyResult,
  type InquiryChannel,
  type InquiryListQuery,
  type InquiryQuickReply,
  type InquiryStatus,
  type InquiryTemplateId,
  type LogInquiryCallInput,
  type ObservationField,
  type RecordInquiryOutcomeInput,
  type VenueInquiry,
  type VenueInquiryDetail,
  type VerificationEvent,
} from '@scm/contract'
import { and, asc, count, desc, eq, gte, inArray, sql, type SQL } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  venueInquiries,
  verificationEvents,
  verificationEvidence,
} from '../../db/venue-verification-schema'
import { observations, venues, verificationTasks } from '../../db/venue-schema'
import { assertId, notFound } from '../../repositories/guards'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../../venue-truth/domain'
import { rowsOf } from '../../venue-truth/repository/tx'
import {
  DEFAULT_VENUE_VERIFICATION_CONFIG,
  VerificationError,
  assertTemplateChannel,
  inquiryParams,
  inquiryPriority,
  inquiryTemplate,
  isWithinSendWindow,
  nextAttemptAt,
  nextInquiryStatus,
  replyDueAt,
  replyObservations,
  tryNextInquiryStatus,
  type InquiryReplyInterpreter,
  type InterpretedReply,
  type SendFailure,
  type VenueVerificationConfig,
} from '../domain'
import { DAY_MS, HOUR_MS } from '../domain/config'
import type { VenueMessenger } from '../messenger'
import { resolveReportsWithTruth } from './reports'
import { ensureInquiryTask } from './tasks'
import {
  type AnswerInput,
  appendEvent,
  clock,
  finishTask,
  holdTask,
  iso,
  recompute,
  recordObservations,
  setUnreachable,
  venueById,
  venueBySlug,
  venueContact,
} from './shared'
import { actorLabel, lockKey, withVerificationWriter, type VerificationActor } from './tx'

export type InquiryOptions = {
  now?: Date
  config?: VenueVerificationConfig
  truthConfig?: VenueTruthConfig
}

export type SendOptions = InquiryOptions & { messenger: VenueMessenger }

/** The template id of inquiry agent conversations (ADR 0032): read turn by turn, not here. */
export const AGENT_TEMPLATE_ID = 'venue_agent_conversation' as const

/** Observations from inquiries carry this source and `sourceRef = venue_inquiry:<id>`. */
export const INQUIRY_SOURCE = 'operator_inquiry' as const
export const inquirySourceRef = (id: string) => `venue_inquiry:${id}`

/** Replies to a number are matched to inquiries sent to it within this window. */
const REPLY_MATCH_DAYS = 30

const inquiryColumns = {
  id: venueInquiries.id,
  venueId: venueInquiries.venueId,
  venueSlug: venues.slug,
  venueName: venues.displayName,
  taskId: venueInquiries.taskId,
  channel: venueInquiries.channel,
  templateId: venueInquiries.templateId,
  templateVersion: venueInquiries.templateVersion,
  params: venueInquiries.params,
  status: venueInquiries.status,
  attempt: venueInquiries.attempt,
  recipient: venueInquiries.recipient,
  providerMessageId: venueInquiries.providerMessageId,
  sentAt: venueInquiries.sentAt,
  replyDueAt: venueInquiries.replyDueAt,
  repliedAt: venueInquiries.repliedAt,
  closedAt: venueInquiries.closedAt,
  nextAttemptAt: venueInquiries.nextAttemptAt,
  createdBy: venueInquiries.createdBy,
  createdAt: venueInquiries.createdAt,
}

type InquiryRow = Awaited<ReturnType<typeof selectInquiry>>[number]

function selectInquiry(tx: Tx) {
  return tx
    .select(inquiryColumns)
    .from(venueInquiries)
    .innerJoin(venues, eq(venues.id, venueInquiries.venueId))
}

function toDto(r: InquiryRow): VenueInquiry {
  return {
    id: r.id,
    venueId: r.venueId,
    venueSlug: r.venueSlug,
    venueName: r.venueName,
    taskId: r.taskId,
    channel: r.channel as InquiryChannel,
    templateId: r.templateId as InquiryTemplateId | null,
    templateVersion: r.templateVersion,
    params: r.params as Record<string, string | number>,
    status: r.status as InquiryStatus,
    attempt: r.attempt,
    recipient: r.recipient,
    sentAt: iso(r.sentAt),
    replyDueAt: iso(r.replyDueAt),
    repliedAt: iso(r.repliedAt),
    closedAt: iso(r.closedAt),
    nextAttemptAt: iso(r.nextAttemptAt),
    createdBy: r.createdBy,
    createdAt: iso(r.createdAt)!,
  }
}

async function loadInquiry(tx: Tx, id: string): Promise<InquiryRow> {
  const [row] = await selectInquiry(tx).where(eq(venueInquiries.id, id))
  if (!row) throw notFound('Inquiry')
  return row
}

/** Locks the inquiry row for a state change. */
async function lockInquiry(tx: Tx, id: string): Promise<InquiryRow> {
  await tx
    .select({ id: venueInquiries.id })
    .from(venueInquiries)
    .where(eq(venueInquiries.id, id))
    .for('update')
  return loadInquiry(tx, id)
}

async function activeInquiryExists(tx: Tx, venueId: string) {
  const [row] = await tx
    .select({ id: venueInquiries.id })
    .from(venueInquiries)
    .where(
      and(eq(venueInquiries.venueId, venueId), inArray(venueInquiries.status, ['draft', 'sent'])),
    )
  return Boolean(row)
}

/** The venue, or the contact it lists, asked not to be contacted (ADR 0032). */
export async function isOptedOut(tx: Tx, venueId: string, phone: string | null) {
  const rows = rowsOf<{ one: number }>(
    await tx.execute(sql`
      select 1 as one from venue_contact_optouts
      where venue_id = ${venueId} or (${phone}::text is not null and phone = ${phone}::text)
      limit 1`),
  )
  return rows.length > 0
}

async function attemptFor(tx: Tx, taskId: string) {
  const [c] = await tx
    .select({ n: count() })
    .from(venueInquiries)
    .where(eq(venueInquiries.taskId, taskId))
  return Number(c!.n) + 1
}

type DraftInput = {
  venueId: string
  channel: 'zalo' | 'sms'
  templateId: InquiryTemplateId
  /** Defaults to the template's current version. */
  templateVersion?: number
  taskId: string
  attempt: number
}

async function insertDraft(
  tx: Tx,
  actor: VerificationActor,
  d: DraftInput,
  now: Date,
): Promise<string> {
  const venue = await venueById(tx, d.venueId)
  const template = assertTemplateChannel(d.templateId, d.channel, d.templateVersion)
  const recipient = await venueContact(tx, d.venueId, d.channel)
  if (!recipient) {
    throw new VerificationError('no_contact_for_channel', `Venue lists no contact for ${d.channel}`)
  }
  await lockKey(tx, `inquiry:${d.venueId}`)
  if (await isOptedOut(tx, d.venueId, recipient)) {
    throw new VerificationError('venue_do_not_contact', 'The venue asked not to be contacted')
  }
  if (await activeInquiryExists(tx, d.venueId)) {
    throw new VerificationError('inquiry_active_exists', 'The venue already has an active inquiry')
  }
  const [row] = await tx
    .insert(venueInquiries)
    .values({
      venueId: d.venueId,
      taskId: d.taskId,
      channel: d.channel,
      templateId: d.templateId,
      templateVersion: template.version,
      params: inquiryParams(d.templateId, { name: venue.displayName }, template.version),
      status: 'draft',
      attempt: d.attempt,
      recipient,
      createdBy: actorLabel(actor),
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: venueInquiries.id })
  await appendEvent(tx, {
    venueId: d.venueId,
    subject: { inquiryId: row!.id },
    kind: 'inquiry_created',
    actor,
    statusTo: 'draft',
    payload: {
      channel: d.channel,
      templateId: d.templateId,
      templateVersion: template.version,
      attempt: d.attempt,
    },
    occurredAt: now,
  })
  return row!.id
}

/**
 * Creates an inquiry for a venue (operator or service), linked to the venue's
 * zalo_inquiry task, and sends it unless `send` is false. Refusals:
 * `no_contact_for_channel`, `inquiry_active_exists`, `template_not_for_channel`,
 * `messenger_not_configured`, `messenger_unavailable` (the draft stays).
 */
export async function createInquiry(
  db: Database,
  actor: VerificationActor,
  input: CreateInquiryInput,
  opts: SendOptions,
): Promise<VenueInquiry> {
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  if (input.send && !opts.messenger.supports(input.channel)) {
    throw new VerificationError('messenger_not_configured', `No provider for ${input.channel}`)
  }
  const id = await withVerificationWriter(db, actor, async (tx) => {
    const venue = await venueBySlug(tx, input.venueSlug)
    const taskId = await ensureInquiryTask(tx, venue, actor, now, cfg)
    return insertDraft(
      tx,
      actor,
      {
        venueId: venue.id,
        channel: input.channel,
        templateId: input.templateId,
        taskId,
        attempt: await attemptFor(tx, taskId),
      },
      now,
    )
  })
  if (!input.send) return getInquirySummary(db, actor, id)
  return sendInquiry(db, actor, id, opts)
}

/**
 * Sends a draft. The row stays locked during the provider call, so one draft is sent at
 * most once by concurrent callers. A wrong number finishes the inquiry (`wrong_number`)
 * and counts against the contact; a provider outage keeps the draft and refuses with
 * `messenger_unavailable` after recording the failure.
 */
export async function sendInquiry(
  db: Database,
  actor: VerificationActor,
  inquiryId: string,
  opts: SendOptions,
): Promise<VenueInquiry> {
  assertId(inquiryId, 'Inquiry')
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const result = await withVerificationWriter(db, actor, async (tx) => {
    const inq = await lockInquiry(tx, inquiryId)
    const status = inq.status as InquiryStatus
    nextInquiryStatus(status, { type: 'send_ok' })
    const channel = inq.channel as 'zalo' | 'sms'
    if (!opts.messenger.supports(channel)) {
      throw new VerificationError('messenger_not_configured', `No provider for ${channel}`)
    }
    const sent = await opts.messenger.send({
      channel,
      to: inq.recipient!,
      templateId: inq.templateId!,
      templateVersion: inq.templateVersion!,
      params: inq.params as Record<string, string | number>,
      trackingId: inq.id,
    })
    if (sent.ok) {
      await markSent(tx, actor, inq, sent.providerMessageId, opts.messenger.id, now, cfg)
      return { error: null }
    }
    const next = await markSendFailed(tx, actor, inq, sent, opts.messenger.id, now, opts)
    return next === 'wrong_number' ? { error: null } : { error: 'messenger_unavailable' as const }
  })
  if (result.error) throw new VerificationError(result.error, 'The messaging provider failed')
  return getInquirySummary(db, actor, inquiryId)
}

/** draft -> sent: the provider accepted the message; wait for a reply until the SLA. */
async function markSent(
  tx: Tx,
  actor: VerificationActor,
  inq: InquiryRow,
  providerMessageId: string,
  messengerId: string,
  now: Date,
  cfg: VenueVerificationConfig,
) {
  const status = inq.status as InquiryStatus
  const next = nextInquiryStatus(status, { type: 'send_ok' })
  const due = replyDueAt(now, cfg)
  await tx
    .update(venueInquiries)
    .set({ status: next, sentAt: now, replyDueAt: due, providerMessageId, updatedAt: now })
    .where(eq(venueInquiries.id, inq.id))
  await appendEvent(tx, {
    venueId: inq.venueId,
    subject: { inquiryId: inq.id },
    kind: 'inquiry_sent',
    actor,
    statusFrom: status,
    statusTo: next,
    payload: { messenger: messengerId, replyDueAt: due.toISOString() },
    occurredAt: now,
  })
  await holdTask(tx, inq.taskId, actorLabel(actor), due, now)
}

/**
 * A send failed: records it; a wrong number (or a number not on the channel) finishes the
 * inquiry as `wrong_number` and counts against the contact. Returns the new status.
 */
async function markSendFailed(
  tx: Tx,
  actor: VerificationActor,
  inq: InquiryRow,
  failure: { reason: SendFailure; providerCode?: string | undefined },
  messengerId: string,
  now: Date,
  opts: InquiryOptions,
): Promise<InquiryStatus> {
  const status = inq.status as InquiryStatus
  const next = nextInquiryStatus(status, { type: 'send_failed', reason: failure.reason })
  await appendEvent(tx, {
    venueId: inq.venueId,
    subject: { inquiryId: inq.id },
    kind: 'inquiry_send_failed',
    actor,
    statusFrom: status,
    statusTo: next,
    payload: {
      reason: failure.reason,
      providerCode: failure.providerCode ?? null,
      messenger: messengerId,
    },
    occurredAt: now,
  })
  if (next === 'wrong_number') {
    // The CHECK wants a send time on non-draft rows: the attempt time.
    await tx
      .update(venueInquiries)
      .set({ status: next, sentAt: now, closedAt: now, updatedAt: now })
      .where(eq(venueInquiries.id, inq.id))
    await applyWrongNumber(tx, inq, now, opts)
  }
  return next
}

/** Applies a finished outcome: observations, task, reachability, reports, recompute. */
async function applyAnswers(
  tx: Tx,
  actor: VerificationActor,
  inq: InquiryRow,
  answers: readonly AnswerInput[],
  extractor: string | null,
  observedAt: Date,
  now: Date,
  opts: InquiryOptions,
) {
  const fields: ObservationField[] = await recordObservations(
    tx,
    inq.venueId,
    answers,
    {
      source: INQUIRY_SOURCE,
      sourceRef: inquirySourceRef(inq.id),
      observedAt,
      fetchedAt: now,
      extractor,
    },
    { inquiryId: inq.id },
  )
  await finishTask(tx, inq.taskId, 'answered', now)
  await setUnreachable(tx, inq.venueId, 'reset')
  await resolveReportsWithTruth(tx, actor, inq.venueId, answers, now, opts.config)
  await recompute(tx, inq.venueId, now, fields, opts.truthConfig)
}

async function applyWrongNumber(tx: Tx, inq: InquiryRow, now: Date, opts: InquiryOptions) {
  await finishTask(tx, inq.taskId, 'unreachable', now)
  await setUnreachable(tx, inq.venueId, 'increment')
  await recompute(tx, inq.venueId, now, [], opts.truthConfig)
}

/** sent -> no_reply: schedule the next attempt, or finish the task when attempts ran out. */
async function applyNoReply(
  tx: Tx,
  actor: VerificationActor,
  inq: InquiryRow,
  now: Date,
  opts: InquiryOptions,
  kind: 'inquiry_timed_out' | 'inquiry_outcome_recorded',
) {
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const status = inq.status as InquiryStatus
  const next = nextInquiryStatus(
    status,
    kind === 'inquiry_timed_out' ? { type: 'timeout' } : { type: 'outcome', outcome: 'no_reply' },
  )
  const retryAt = nextAttemptAt(now, inq.attempt, cfg)
  await tx
    .update(venueInquiries)
    .set({ status: next, nextAttemptAt: retryAt, updatedAt: now })
    .where(eq(venueInquiries.id, inq.id))
  await appendEvent(tx, {
    venueId: inq.venueId,
    subject: { inquiryId: inq.id },
    kind,
    actor,
    statusFrom: status,
    statusTo: next,
    payload: { outcome: 'no_reply', attempt: inq.attempt, nextAttemptAt: iso(retryAt) },
    occurredAt: now,
  })
  if (retryAt) {
    await holdTask(tx, inq.taskId, actorLabel(actor), retryAt, now)
  } else {
    await finishTask(tx, inq.taskId, 'no_answer', now)
    await setUnreachable(tx, inq.venueId, 'increment')
    await recompute(tx, inq.venueId, now, [], opts.truthConfig)
  }
}

/** Answers recorded by an operator count as one observation set at full confidence. */
function operatorAnswers(
  inq: { channel: string; recipient: string | null },
  answers: readonly { field: ObservationField; value: unknown }[],
): AnswerInput[] {
  const status = answers.find((a) => a.field === 'status')
  const closed = status !== undefined && status.value !== 'open'
  const interpreted: InterpretedReply = {
    verdict: closed ? 'closed' : 'confirmed',
    answers: answers.map((a) => ({ field: a.field, value: a.value, confidence: 1 })),
    interpreter: 'operator',
  }
  return replyObservations(interpreted, {
    channel: inq.channel as InquiryChannel,
    recipient: inq.recipient,
  }).map((a) => ({ ...a, confidence: null }))
}

/**
 * An operator records what the venue answered (or that nobody answered / the number is
 * wrong) for a sent, replied or timed-out inquiry. Answers become `operator_inquiry`
 * observations linked to the inquiry; a non-open `status` answer is a closure.
 */
export async function recordInquiryOutcome(
  db: Database,
  actor: VerificationActor,
  inquiryId: string,
  input: RecordInquiryOutcomeInput,
  opts: InquiryOptions = {},
): Promise<VenueInquiry> {
  assertId(inquiryId, 'Inquiry')
  const now = clock(opts)
  const answeredAt = input.answeredAt ? new Date(input.answeredAt) : now
  await withVerificationWriter(db, actor, async (tx) => {
    const inq = await lockInquiry(tx, inquiryId)
    await applyOutcome(tx, actor, inq, input.outcome, input.answers, answeredAt, now, opts)
  })
  return getInquirySummary(db, actor, inquiryId)
}

async function applyOutcome(
  tx: Tx,
  actor: VerificationActor,
  inq: InquiryRow,
  outcome: RecordInquiryOutcomeInput['outcome'],
  answers: readonly { field: ObservationField; value: unknown }[],
  answeredAt: Date,
  now: Date,
  opts: InquiryOptions,
) {
  const status = inq.status as InquiryStatus
  if (outcome === 'no_reply') {
    await applyNoReply(tx, actor, inq, now, opts, 'inquiry_outcome_recorded')
    return
  }
  const next = nextInquiryStatus(status, { type: 'outcome', outcome })
  await tx
    .update(venueInquiries)
    .set({ status: next, closedAt: now, nextAttemptAt: null, updatedAt: now })
    .where(eq(venueInquiries.id, inq.id))
  await appendEvent(tx, {
    venueId: inq.venueId,
    subject: { inquiryId: inq.id },
    kind: 'inquiry_outcome_recorded',
    actor,
    statusFrom: status,
    statusTo: next,
    payload: { outcome, answers: answers.length },
    occurredAt: now,
  })
  if (outcome === 'wrong_number') await applyWrongNumber(tx, inq, now, opts)
  else
    await applyAnswers(tx, actor, inq, operatorAnswers(inq, answers), null, answeredAt, now, opts)
}

/**
 * Logs a manual phone call (channel `phone_call_log`) and its outcome in one step. The
 * call is a finished inquiry; it answers the venue's zalo_inquiry task when it got an
 * answer. Another active Zalo/SMS inquiry is left alone.
 */
export async function logInquiryCall(
  db: Database,
  actor: VerificationActor,
  input: LogInquiryCallInput,
  opts: InquiryOptions = {},
): Promise<VenueInquiry> {
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const calledAt = input.calledAt ? new Date(input.calledAt) : now
  const id = await withVerificationWriter(db, actor, async (tx) => {
    const venue = await venueBySlug(tx, input.venueSlug)
    const recipient = input.recipient ?? (await venueContact(tx, venue.id, 'phone_call_log'))
    if (!recipient) throw new VerificationError('no_contact_for_channel', 'Venue lists no phone')
    const taskId = await ensureInquiryTask(tx, venue, actor, now, cfg)
    const [row] = await tx
      .insert(venueInquiries)
      .values({
        venueId: venue.id,
        taskId,
        channel: 'phone_call_log',
        status: input.outcome === 'no_reply' ? 'no_reply' : 'closed_confirmed',
        attempt: Math.min(20, await attemptFor(tx, taskId)),
        recipient,
        createdBy: actorLabel(actor),
        sentAt: calledAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: venueInquiries.id })
    const inquiryId = row!.id
    await appendEvent(tx, {
      venueId: venue.id,
      subject: { inquiryId },
      kind: 'inquiry_created',
      actor,
      statusTo: 'sent',
      payload: { channel: 'phone_call_log' },
      occurredAt: now,
    })
    // Replay the outcome on a "sent" view of the row so the state machine decides.
    const inq = { ...(await loadInquiry(tx, inquiryId)), status: 'sent' }
    await applyOutcome(tx, actor, inq, input.outcome, input.answers, calledAt, now, opts)
    return inquiryId
  })
  return getInquirySummary(db, actor, id)
}

/**
 * Stores an inbound reply (service). Matched by the provider's message id when threaded,
 * otherwise to the latest inquiry sent to that number on that channel within 30 days.
 * Idempotent on (channel, providerReplyId). Interpretation happens later
 * (processInquiryReplies), so a slow model never blocks the provider's webhook.
 */
export async function ingestInquiryReply(
  db: Database,
  actor: VerificationActor,
  input: InboundInquiryReply,
  opts: { now?: Date } = {},
): Promise<InboundReplyResult> {
  const now = clock(opts)
  const receivedAt = new Date(input.receivedAt)
  return withVerificationWriter(db, actor, async (tx) => {
    let match: { id: string } | undefined
    if (input.inReplyTo) {
      ;[match] = await tx
        .select({ id: venueInquiries.id })
        .from(venueInquiries)
        .where(
          and(
            eq(venueInquiries.channel, input.channel),
            eq(venueInquiries.providerMessageId, input.inReplyTo),
          ),
        )
    }
    if (!match) {
      ;[match] = await tx
        .select({ id: venueInquiries.id })
        .from(venueInquiries)
        .where(
          and(
            eq(venueInquiries.recipient, input.from),
            eq(venueInquiries.channel, input.channel),
            inArray(venueInquiries.status, [
              'sent',
              'replied',
              'no_reply',
              'closed_confirmed',
              'wrong_number',
            ]),
            gte(venueInquiries.sentAt, new Date(receivedAt.getTime() - REPLY_MATCH_DAYS * DAY_MS)),
          ),
        )
        .orderBy(desc(venueInquiries.sentAt))
        .limit(1)
    }
    if (!match) return { status: 'unmatched', inquiryId: null }

    const inq = await lockInquiry(tx, match.id)
    const status = inq.status as InquiryStatus
    const next = nextInquiryStatus(status, { type: 'reply' })
    const eventId = await appendEvent(tx, {
      venueId: inq.venueId,
      subject: { inquiryId: inq.id },
      kind: 'inquiry_reply_received',
      actor,
      statusFrom: status,
      statusTo: next,
      payload: {
        text: input.text,
        quickReply: input.quickReply ?? null,
        providerReplyId: input.providerReplyId,
      },
      idempotencyKey: `reply:${input.channel}:${input.providerReplyId}`,
      occurredAt: receivedAt,
    })
    if (!eventId) return { status: 'duplicate', inquiryId: inq.id }
    if (next !== status || !inq.repliedAt) {
      await tx
        .update(venueInquiries)
        .set({ status: next, repliedAt: inq.repliedAt ?? receivedAt, updatedAt: now })
        .where(eq(venueInquiries.id, inq.id))
    }
    return { status: 'recorded', inquiryId: inq.id }
  })
}

export type ProcessRepliesResult = {
  processed: number
  closedConfirmed: number
  wrongNumber: number
  unclear: number
  failed: number
}

type PendingReply = { id: string; inquiryId: string; payload: unknown; occurredAt: Date }

/**
 * Interprets replies not interpreted yet (service, worker job). Each inquiry's pending
 * replies are read together; the interpreter runs outside any transaction, then the
 * verdict is applied under the row lock with an idempotency key per reply, so a retried
 * or concurrent job applies it once. Unclear replies stay `replied` for an operator.
 */
export async function processInquiryReplies(
  db: Database,
  actor: VerificationActor,
  interpreter: InquiryReplyInterpreter,
  opts: InquiryOptions & { limit?: number } = {},
): Promise<ProcessRepliesResult> {
  const now = clock(opts)
  const result: ProcessRepliesResult = {
    processed: 0,
    closedConfirmed: 0,
    wrongNumber: 0,
    unclear: 0,
    failed: 0,
  }
  const pending = await withVerificationWriter(db, actor, async (tx) => {
    const rows = rowsOf<{
      id: string
      inquiry_id: string
      payload: unknown
      occurred_at: string | Date
    }>(
      await tx.execute(sql`
        select e.id, e.inquiry_id, e.payload, e.occurred_at
        from verification_events e
        join venue_inquiries i on i.id = e.inquiry_id
        where e.kind = 'inquiry_reply_received' and i.status = 'replied'
          and i.template_id is distinct from ${AGENT_TEMPLATE_ID}
          and not exists (
            select 1 from verification_events x where x.idempotency_key = 'interpret:' || e.id::text)
        order by e.occurred_at asc
        limit ${Math.max(1, Math.min(500, (opts.limit ?? 50) * 5))}`),
    )
    return rows.map<PendingReply>((r) => ({
      id: r.id,
      inquiryId: r.inquiry_id,
      payload: r.payload,
      occurredAt: new Date(r.occurred_at),
    }))
  })
  const byInquiry = new Map<string, PendingReply[]>()
  for (const p of pending) {
    const list = byInquiry.get(p.inquiryId) ?? []
    list.push(p)
    byInquiry.set(p.inquiryId, list)
  }
  for (const [inquiryId, replies] of [...byInquiry].slice(0, opts.limit ?? 50)) {
    try {
      const outcome = await interpretInquiry(db, actor, inquiryId, replies, interpreter, now, opts)
      if (outcome === null) continue
      result.processed++
      if (outcome === 'closed_confirmed') result.closedConfirmed++
      else if (outcome === 'wrong_number') result.wrongNumber++
      else result.unclear++
    } catch {
      // One bad reply (model outage, invalid answer) must not stop the others; it is retried.
      result.failed++
    }
  }
  return result
}

async function interpretInquiry(
  db: Database,
  actor: VerificationActor,
  inquiryId: string,
  replies: PendingReply[],
  interpreter: InquiryReplyInterpreter,
  now: Date,
  opts: InquiryOptions,
): Promise<InquiryStatus | null> {
  const ctx = await withVerificationWriter(db, actor, async (tx) => loadInquiry(tx, inquiryId))
  const texts = replies
    .map((r) => String((r.payload as { text?: unknown }).text ?? ''))
    .filter(Boolean)
  const quick =
    [...replies]
      .reverse()
      .map((r) => (r.payload as { quickReply?: InquiryQuickReply | null }).quickReply ?? null)
      .find((q) => q !== null) ?? null
  // Only messaged inquiries (zalo, sms) receive replies, and those always carry a template.
  const asks = inquiryTemplate(ctx.templateId as InquiryTemplateId, ctx.templateVersion!).asks
  const interpreted = await interpreter.interpret({
    text: texts.join('\n'),
    quickReply: quick,
    asks,
    venueName: ctx.venueName,
    channel: ctx.channel as InquiryChannel,
    receivedAt: replies[replies.length - 1]!.occurredAt.toISOString(),
  })
  const answeredAt = replies[replies.length - 1]!.occurredAt

  return withVerificationWriter(db, actor, async (tx) => {
    const inq = await lockInquiry(tx, inquiryId)
    if (inq.status !== 'replied') return null
    let claimed = false
    for (const r of replies) {
      const id = await appendEvent(tx, {
        venueId: inq.venueId,
        subject: { inquiryId },
        kind: 'inquiry_reply_interpreted',
        actor,
        statusFrom: 'replied',
        statusTo: null,
        payload: {
          replyEventId: r.id,
          interpreter: interpreted.interpreter,
          verdict: interpreted.verdict,
          answers: interpreted.answers.map((a) => ({ field: a.field, confidence: a.confidence })),
        },
        idempotencyKey: `interpret:${r.id}`,
        occurredAt: now,
      })
      if (id) claimed = true
    }
    if (!claimed) return null
    const next = nextInquiryStatus('replied', { type: 'interpreted', verdict: interpreted.verdict })
    if (next === 'replied') return 'replied'
    await tx
      .update(venueInquiries)
      .set({ status: next, closedAt: now, nextAttemptAt: null, updatedAt: now })
      .where(eq(venueInquiries.id, inq.id))
    if (next === 'wrong_number') {
      await applyWrongNumber(tx, inq, now, opts)
    } else {
      const answers = replyObservations(interpreted, {
        channel: inq.channel as InquiryChannel,
        recipient: inq.recipient,
      })
      try {
        await tx.transaction((sp) =>
          applyAnswers(sp, actor, inq, answers, interpreted.interpreter, answeredAt, now, opts),
        )
      } catch {
        // An interpreter produced a value the contract refuses: keep only the valid ones.
        const valid = answers.filter((a) => isValidAnswer(a))
        await applyAnswers(tx, actor, inq, valid, interpreted.interpreter, answeredAt, now, opts)
      }
    }
    return next
  })
}

/** Mirrors recordObservations' validation without touching the database. */
export function isValidAnswer(a: AnswerInput): boolean {
  const probe = new Date(0).toISOString()
  return observationInput.safeParse({
    field: a.field,
    value: a.value,
    source: INQUIRY_SOURCE,
    sourceRef: 'probe',
    observedAt: probe,
    fetchedAt: probe,
    evidenceKey: null,
    extractor: null,
    extractorConfidence: null,
  }).success
}

export type ExpireResult = { timedOut: number; retriesScheduled: number; exhausted: number }

/** SLA sweep (service): sent inquiries past their reply deadline become `no_reply`. */
export async function expireInquiries(
  db: Database,
  actor: VerificationActor,
  opts: InquiryOptions & { limit?: number } = {},
): Promise<ExpireResult> {
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const result: ExpireResult = { timedOut: 0, retriesScheduled: 0, exhausted: 0 }
  const due = await withVerificationWriter(db, actor, (tx) =>
    tx
      .select({ id: venueInquiries.id })
      .from(venueInquiries)
      .where(
        and(
          eq(venueInquiries.status, 'sent'),
          sql`${venueInquiries.replyDueAt} <= ${now.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(asc(venueInquiries.replyDueAt))
      .limit(opts.limit ?? 200),
  )
  for (const { id } of due) {
    const r = await withVerificationWriter(db, actor, async (tx) => {
      const inq = await lockInquiry(tx, id)
      if (inq.status !== 'sent' || !inq.replyDueAt || inq.replyDueAt.getTime() > now.getTime()) {
        return 'skipped' as const
      }
      await applyNoReply(tx, actor, inq, now, opts, 'inquiry_timed_out')
      return nextAttemptAt(now, inq.attempt, cfg) ? ('retry' as const) : ('exhausted' as const)
    })
    if (r === 'skipped') continue
    result.timedOut++
    if (r === 'retry') result.retriesScheduled++
    else result.exhausted++
  }
  return result
}

/**
 * Planner (service): queues zalo_inquiry tasks for venues worth asking, by
 * inquiryPriority (demand, uncertainty, staleness, conflicting facts, open reports).
 * Skips venues without a listed contact, with an unreachable contact, verified within the
 * cooldown, or already holding an active zalo_inquiry task.
 */
export async function planInquiryTasks(
  db: Database,
  actor: VerificationActor,
  opts: InquiryOptions & { limit?: number } = {},
): Promise<{ queued: number }> {
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const truthCfg = opts.truthConfig ?? DEFAULT_VENUE_TRUTH_CONFIG
  const limit = opts.limit ?? 100
  return withVerificationWriter(db, actor, async (tx) => {
    const cooldown = new Date(now.getTime() - cfg.inquiry.cooldownDays * DAY_MS)
    const rows = rowsOf<{
      id: string
      demand_weight: number
      confidence: number
      last_verified_at: string | Date | null
      conflicts: number
      reports: number
    }>(
      await tx.execute(sql`
        select v.id, v.demand_weight, v.confidence, v.last_verified_at,
          (select count(*)::int from venue_facts f where f.venue_id = v.id and f.conflicting) as conflicts,
          (select count(*)::int from venue_reports r where r.venue_id = v.id and r.outcome is null and r.status <> 'dismissed') as reports
        from venues v
        where v.phone_unreachable_count < ${truthCfg.unreachableLimit}
          and (v.last_verified_at is null or v.last_verified_at < ${cooldown.toISOString()}::timestamptz)
          and exists (select 1 from venue_facts f where f.venue_id = v.id and f.field in ('phone', 'zalo'))
          and not exists (select 1 from venue_contact_optouts o where o.venue_id = v.id)
          and not exists (
            select 1 from verification_tasks t
            where t.venue_id = v.id and t.kind = 'zalo_inquiry' and t.status in ('open', 'claimed'))
          -- An agent conversation (ADR 0032) is a contact too: whatever its end, the venue is
          -- not asked again before the cooldown.
          and not exists (
            select 1 from agent_conversations c
            where c.venue_id = v.id and c.created_at > ${cooldown.toISOString()}::timestamptz)
        order by v.demand_weight * (1 - v.confidence) desc, v.id
        limit ${limit * 5}`),
    )
    const scored = rows
      .map((r) => ({
        id: r.id,
        priority: inquiryPriority(
          {
            demandWeight: Number(r.demand_weight),
            confidence: Number(r.confidence),
            daysSinceVerified: r.last_verified_at
              ? (now.getTime() - new Date(r.last_verified_at).getTime()) / DAY_MS
              : null,
            conflictingFacts: Number(r.conflicts),
            openReports: Number(r.reports),
          },
          truthCfg.verifiedWithinDays,
          cfg,
        ),
      }))
      .filter((r) => r.priority >= cfg.inquiry.minPriority)
      .sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
      .slice(0, limit)
    if (scored.length === 0) return { queued: 0 }
    const inserted = await tx
      .insert(verificationTasks)
      .values(
        scored.map((s) => ({
          venueId: s.id,
          kind: 'zalo_inquiry' as const,
          field: null,
          scope: '',
          priority: s.priority,
          createdBy: actorLabel(actor),
        })),
      )
      .onConflictDoNothing()
      .returning({ id: verificationTasks.id })
    return { queued: inserted.length }
  })
}

export type DispatchResult = {
  sent: number
  wrongNumber: number
  failed: number
  skipped: 'outside_send_window' | 'messenger_not_configured' | null
}

/**
 * Dispatcher (service): takes zalo_inquiry tasks by priority (open ones, or ones whose
 * hold ran out: retries after backoff), creates the next attempt and sends it. Stops at
 * `dispatchPerRun`, outside the local send window, or when the provider fails.
 */
export async function dispatchInquiries(
  db: Database,
  actor: VerificationActor,
  opts: SendOptions & { limit?: number },
): Promise<DispatchResult> {
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const truthCfg = opts.truthConfig ?? DEFAULT_VENUE_TRUTH_CONFIG
  const result: DispatchResult = { sent: 0, wrongNumber: 0, failed: 0, skipped: null }
  if (!isWithinSendWindow(now, cfg)) return { ...result, skipped: 'outside_send_window' }
  const channels = (['zalo', 'sms'] as const).filter((c) => opts.messenger.supports(c))
  if (channels.length === 0) return { ...result, skipped: 'messenger_not_configured' }
  const limit = Math.min(opts.limit ?? cfg.inquiry.dispatchPerRun, cfg.inquiry.dispatchPerRun)

  for (let i = 0; i < limit; i++) {
    const draftId = await withVerificationWriter(db, actor, async (tx) => {
      const picked = rowsOf<{ id: string; venue_id: string }>(
        await tx.execute(sql`
          select t.id, t.venue_id from verification_tasks t
          join venues v on v.id = t.venue_id
          where t.kind = 'zalo_inquiry'
            and (t.status = 'open' or (t.status = 'claimed' and t.claim_expires_at <= ${now.toISOString()}::timestamptz))
            and t.priority >= ${cfg.inquiry.minPriority}
            and v.phone_unreachable_count < ${truthCfg.unreachableLimit}
            and not exists (
              select 1 from venue_inquiries q where q.venue_id = t.venue_id and q.status in ('draft', 'sent'))
            and not exists (select 1 from venue_contact_optouts o where o.venue_id = t.venue_id)
            and not exists (
              select 1 from agent_conversations c
              where c.venue_id = t.venue_id and c.status in ('active', 'needs_human'))
          order by t.priority desc, t.created_at asc
          limit 1
          for update of t skip locked`),
      )[0]
      if (!picked) return null
      const attempt = await attemptFor(tx, picked.id)
      if (attempt > cfg.inquiry.maxAttempts) {
        await finishTask(tx, picked.id, 'no_answer', now)
        return 'continue' as const
      }
      let channel: 'zalo' | 'sms' | null = null
      for (const c of channels) {
        if (await venueContact(tx, picked.venue_id, c)) {
          channel = c
          break
        }
      }
      if (!channel) {
        await finishTask(tx, picked.id, 'not_applicable', now)
        return 'continue' as const
      }
      const id = await insertDraft(
        tx,
        actor,
        {
          venueId: picked.venue_id,
          channel,
          templateId: 'venue_confirm_details',
          taskId: picked.id,
          attempt,
        },
        now,
      )
      // Hold the task while the draft is sent; sendInquiry extends it to the reply deadline.
      await holdTask(tx, picked.id, actorLabel(actor), new Date(now.getTime() + HOUR_MS), now)
      return id
    })
    if (draftId === null) break
    if (draftId === 'continue') continue
    try {
      const sent = await sendInquiry(db, actor, draftId, opts)
      if (sent.status === 'sent') result.sent++
      else result.wrongNumber++
    } catch {
      result.failed++
      break
    }
  }
  return result
}

export async function listInquiries(
  db: Database,
  actor: VerificationActor,
  q: Partial<InquiryListQuery> = {},
): Promise<VenueInquiry[]> {
  return withVerificationWriter(db, actor, async (tx) => {
    const where: SQL[] = []
    if (q.status) where.push(eq(venueInquiries.status, q.status))
    if (q.venueSlug) where.push(eq(venues.slug, q.venueSlug))
    const rows = await selectInquiry(tx)
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(venueInquiries.createdAt), desc(venueInquiries.id))
      .limit(q.limit ?? 50)
    return rows.map(toDto)
  })
}

async function getInquirySummary(db: Database, actor: VerificationActor, id: string) {
  return withVerificationWriter(db, actor, async (tx) => toDto(await loadInquiry(tx, id)))
}

export async function getInquiry(
  db: Database,
  actor: VerificationActor,
  inquiryId: string,
): Promise<VenueInquiryDetail> {
  assertId(inquiryId, 'Inquiry')
  return withVerificationWriter(db, actor, async (tx) => {
    const inq = toDto(await loadInquiry(tx, inquiryId))
    const events = await tx
      .select()
      .from(verificationEvents)
      .where(eq(verificationEvents.inquiryId, inquiryId))
      .orderBy(asc(verificationEvents.occurredAt), asc(verificationEvents.id))
    const evidence = await tx
      .select({
        observationId: observations.id,
        field: observations.field,
        value: observations.value,
      })
      .from(verificationEvidence)
      .innerJoin(observations, eq(observations.id, verificationEvidence.observationId))
      .where(eq(verificationEvidence.inquiryId, inquiryId))
      .orderBy(asc(observations.field))
    return {
      ...inq,
      events: events.map(toEventDto),
      evidence: evidence.map((e) => ({
        observationId: e.observationId,
        field: e.field,
        value: e.value,
      })),
    }
  })
}

export function toEventDto(e: typeof verificationEvents.$inferSelect): VerificationEvent {
  return {
    id: e.id,
    kind: e.kind as VerificationEvent['kind'],
    statusFrom: e.statusFrom,
    statusTo: e.statusTo,
    actor: e.actor,
    occurredAt: iso(e.occurredAt)!,
    payload: e.payload as Record<string, unknown>,
  }
}

// ---------------------------------------------------------------------------
// Inquiry operations for the inquiry agent (ADR 0032). The agent drives one inquiry per
// conversation through the same state machine, events, SLA and observation path.

export type AgentInquiryDraft = {
  venueId: string
  taskId: string
  attempt: number
  catalogVersion: number
}

/** Creates the agent conversation's inquiry (a draft on the zalo channel). */
export async function createAgentInquiryDraft(
  tx: Tx,
  actor: VerificationActor,
  d: AgentInquiryDraft,
  now: Date,
): Promise<{ inquiryId: string; recipient: string }> {
  const inquiryId = await insertDraft(
    tx,
    actor,
    {
      venueId: d.venueId,
      channel: 'zalo',
      templateId: AGENT_TEMPLATE_ID,
      templateVersion: d.catalogVersion,
      taskId: d.taskId,
      attempt: d.attempt,
    },
    now,
  )
  const inq = await loadInquiry(tx, inquiryId)
  return { inquiryId, recipient: inq.recipient! }
}

/** The next attempt number of a task (1-based). */
export const nextInquiryAttempt = attemptFor

/** The agent's opener went out: draft -> sent (reply SLA, task hold). Locks the row. */
export async function markAgentInquirySent(
  tx: Tx,
  actor: VerificationActor,
  inquiryId: string,
  providerMessageId: string,
  messengerId: string,
  now: Date,
  cfg: VenueVerificationConfig = DEFAULT_VENUE_VERIFICATION_CONFIG,
) {
  const inq = await lockInquiry(tx, inquiryId)
  if (inq.status !== 'draft') return
  await markSent(tx, actor, inq, providerMessageId, messengerId, now, cfg)
}

/** The agent's opener could not reach the contact: draft -> wrong_number. */
export async function markAgentInquiryUnreachable(
  tx: Tx,
  actor: VerificationActor,
  inquiryId: string,
  failure: { reason: SendFailure; providerCode?: string | undefined },
  messengerId: string,
  now: Date,
  opts: InquiryOptions = {},
) {
  const inq = await lockInquiry(tx, inquiryId)
  if (inq.status !== 'draft') return inq.status as InquiryStatus
  return markSendFailed(tx, actor, inq, failure, messengerId, now, opts)
}

/**
 * A venue message arrived for the agent's inquiry: sent / no_reply -> replied (a message
 * to a finished inquiry is recorded and changes nothing). Idempotent on the provider id.
 */
export async function recordAgentInquiryReply(
  tx: Tx,
  actor: VerificationActor,
  inquiryId: string,
  reply: { providerReplyId: string; text: string; receivedAt: Date },
  now: Date,
): Promise<InquiryStatus> {
  const inq = await lockInquiry(tx, inquiryId)
  const status = inq.status as InquiryStatus
  // A draft has not reached the venue; nothing to reply to yet.
  if (status === 'draft') return status
  const next = nextInquiryStatus(status, { type: 'reply' })
  const eventId = await appendEvent(tx, {
    venueId: inq.venueId,
    subject: { inquiryId: inq.id },
    kind: 'inquiry_reply_received',
    actor,
    statusFrom: status,
    statusTo: next,
    payload: { text: reply.text, quickReply: null, providerReplyId: reply.providerReplyId },
    idempotencyKey: `reply:zalo:${reply.providerReplyId}`,
    occurredAt: reply.receivedAt,
  })
  if (eventId && (next !== status || !inq.repliedAt)) {
    await tx
      .update(venueInquiries)
      .set({ status: next, repliedAt: inq.repliedAt ?? reply.receivedAt, updatedAt: now })
      .where(eq(venueInquiries.id, inq.id))
  }
  return next
}

/**
 * Records facts the venue stated in one turn as `operator_inquiry` observations of the
 * inquiry (evidence in verification_evidence), judges open reports against them and
 * recomputes the venue. Returns the ids of the observations this call added.
 */
export async function recordAgentInquiryAnswers(
  tx: Tx,
  actor: VerificationActor,
  inquiryId: string,
  answers: readonly AnswerInput[],
  extractor: string,
  observedAt: Date,
  now: Date,
  opts: InquiryOptions = {},
): Promise<string[]> {
  const inq = await loadInquiry(tx, inquiryId)
  const valid = answers.filter(isValidAnswer)
  if (valid.length === 0) return []
  const meta = {
    source: INQUIRY_SOURCE,
    sourceRef: inquirySourceRef(inq.id),
    observedAt,
    fetchedAt: now,
    extractor,
  }
  const fields = await recordObservations(tx, inq.venueId, valid, meta, { inquiryId: inq.id })
  await resolveReportsWithTruth(tx, actor, inq.venueId, valid, now, opts.config)
  await recompute(tx, inq.venueId, now, fields, opts.truthConfig)
  const rows = await tx
    .select({ id: observations.id })
    .from(observations)
    .where(
      and(
        eq(observations.venueId, inq.venueId),
        eq(observations.source, INQUIRY_SOURCE),
        eq(observations.sourceRef, meta.sourceRef),
        eq(observations.observedAt, observedAt),
      ),
    )
  return rows.map((r) => r.id)
}

/**
 * Ends the agent's inquiry:
 * - answered: closed_confirmed (the facts are already recorded turn by turn); the task is
 *   answered and the contact is reachable again;
 * - wrong_number: as ADR 0028 (task unreachable, one more unreachable strike);
 * - cancel: the owner withdrew it before any answer; the task is not applicable.
 * A finished inquiry is left alone.
 */
export async function finishAgentInquiry(
  tx: Tx,
  actor: VerificationActor,
  inquiryId: string,
  how: 'answered' | 'wrong_number' | 'cancel',
  now: Date,
  opts: InquiryOptions = {},
): Promise<InquiryStatus> {
  const inq = await lockInquiry(tx, inquiryId)
  const status = inq.status as InquiryStatus
  const event =
    how === 'cancel'
      ? ({ type: 'cancel' } as const)
      : status === 'replied'
        ? ({
            type: 'interpreted',
            verdict: how === 'answered' ? 'confirmed' : 'wrong_number',
          } as const)
        : ({ type: 'outcome', outcome: how } as const)
  const next = tryNextInquiryStatus(status, event)
  if (next === null || next === status) return status
  await tx
    .update(venueInquiries)
    .set({
      status: next,
      // The CHECK wants a send time on non-draft rows: a withdrawn draft never went out.
      sentAt: inq.sentAt ?? now,
      closedAt: now,
      nextAttemptAt: null,
      updatedAt: now,
    })
    .where(eq(venueInquiries.id, inq.id))
  await appendEvent(tx, {
    venueId: inq.venueId,
    subject: { inquiryId: inq.id },
    kind: 'inquiry_outcome_recorded',
    actor,
    statusFrom: status,
    statusTo: next,
    payload: { outcome: how, by: 'inquiry_agent' },
    occurredAt: now,
  })
  if (next === 'wrong_number') {
    await applyWrongNumber(tx, inq, now, opts)
  } else if (next === 'closed_confirmed') {
    await finishTask(tx, inq.taskId, 'answered', now)
    await setUnreachable(tx, inq.venueId, 'reset')
    await recompute(tx, inq.venueId, now, [], opts.truthConfig)
  } else {
    await finishTask(tx, inq.taskId, 'not_applicable', now)
  }
  return next
}
