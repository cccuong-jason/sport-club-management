import type {
  AgentConversation,
  AgentController,
  AgentConversationStatus,
  AgentHandoffReason,
  AgentMessagePurpose,
  AgentMode,
  AgentOutboxItem,
  AgentOutboxStatus,
  AgentPauseReason,
  AgentSlot,
  AgentSlots,
  AgentTranscriptKind,
  AgentTransport,
  InquiryStatus,
} from '@scm/contract'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import {
  agentContacts,
  agentConversations,
  agentOutbox,
  agentSettings,
  agentTranscript,
  PENDING_OUTBOX_STATUSES,
} from '../../db/inquiry-agent-schema'
import { venues } from '../../db/venue-schema'
import { venueInquiries } from '../../db/venue-verification-schema'
import { notFound } from '../../repositories/guards'
import { rowsOf } from '../../venue-truth/repository/tx'
import type { VenueTruthConfig } from '../../venue-truth/domain'
import { DEFAULT_VENUE_VERIFICATION_CONFIG } from '../../venue-verification/domain/config'
import type { VenueVerificationConfig } from '../../venue-verification/domain/config'
import { actorLabel, type VerificationActor } from '../../venue-verification/repository/tx'
import {
  AGENT_HOUR_MS,
  DEFAULT_INQUIRY_AGENT_CONFIG,
  agentLocalDayStart,
  agentOpenerDelayMs,
  agentReplyDelayMs,
  agentTypingMs,
  isAgentPaused,
  type AgentConversationState,
  type InquiryAgentConfig,
  type RenderedMessage,
} from '../domain'
import { uuidv7 } from '../../db/uuidv7'

export const TRANSPORT: AgentTransport = 'zalo_personal'

export type AgentOptions = {
  now?: Date
  config?: InquiryAgentConfig
  verificationConfig?: VenueVerificationConfig
  truthConfig?: VenueTruthConfig
}

export const agentClock = (opts: { now?: Date | undefined }) => opts.now ?? new Date()
export const agentCfg = (opts: { config?: InquiryAgentConfig | undefined }) =>
  opts.config ?? DEFAULT_INQUIRY_AGENT_CONFIG
export const verificationCfg = (opts: { verificationConfig?: VenueVerificationConfig }) =>
  opts.verificationConfig ?? DEFAULT_VENUE_VERIFICATION_CONFIG
/** Inquiry options for the ADR 0028 helpers. */
export const inquiryOpts = (opts: AgentOptions) => ({
  config: verificationCfg(opts),
  ...(opts.truthConfig ? { truthConfig: opts.truthConfig } : {}),
})

export const isoOf = (d: Date | string | null | undefined): string | null =>
  d === null || d === undefined ? null : new Date(d).toISOString()

// ---------------------------------------------------------------------------
// Transcript

export type TranscriptInput = {
  kind: AgentTranscriptKind
  author: 'venue' | 'agent' | 'owner' | 'system'
  conversationId?: string | null
  venueId?: string | null
  text?: string | null
  providerMessageId?: string | null
  outboxId?: string | null
  payload?: Record<string, unknown>
  idempotencyKey?: string | null
  occurredAt: Date
}

/** Appends a transcript entry. With an idempotency key, a replay inserts nothing (null). */
export async function appendTranscript(
  tx: Tx,
  actor: VerificationActor,
  e: TranscriptInput,
): Promise<string | null> {
  const [row] = await tx
    .insert(agentTranscript)
    .values({
      transport: TRANSPORT,
      conversationId: e.conversationId ?? null,
      venueId: e.venueId ?? null,
      kind: e.kind,
      author: e.author,
      text: e.text ?? null,
      providerMessageId: e.providerMessageId ?? null,
      outboxId: e.outboxId ?? null,
      payload: e.payload ?? {},
      actor: actorLabel(actor),
      idempotencyKey: e.idempotencyKey ?? null,
      occurredAt: e.occurredAt,
    })
    .onConflictDoNothing()
    .returning({ id: agentTranscript.id })
  return row?.id ?? null
}

// ---------------------------------------------------------------------------
// Settings

export type SettingsRow = typeof agentSettings.$inferSelect

export async function loadSettings(tx: Tx, lock = false): Promise<SettingsRow> {
  const q = tx.select().from(agentSettings).where(eq(agentSettings.transport, TRANSPORT))
  const [row] = lock ? await q.for('update') : await q
  if (row) return row
  // The migration seeds the row; recreate it if someone removed it.
  await tx.insert(agentSettings).values({ transport: TRANSPORT }).onConflictDoNothing()
  const [again] = await tx
    .select()
    .from(agentSettings)
    .where(eq(agentSettings.transport, TRANSPORT))
  return again!
}

/** Ends an automatic pause whose time is up. Returns the fresh row. */
export async function autoResume(
  tx: Tx,
  actor: VerificationActor,
  s: SettingsRow,
  now: Date,
): Promise<SettingsRow> {
  if (!s.paused || isAgentPaused(s, now)) return s
  const [row] = await tx
    .update(agentSettings)
    .set({
      paused: false,
      pauseReason: null,
      pausedAt: null,
      pausedUntil: null,
      updatedBy: actorLabel(actor),
      updatedAt: now,
    })
    .where(eq(agentSettings.transport, TRANSPORT))
    .returning()
  await appendTranscript(tx, actor, {
    kind: 'transport_resumed',
    author: 'system',
    payload: { automatic: true, after: s.pauseReason },
    occurredAt: now,
  })
  return row!
}

export async function pauseTransport(
  tx: Tx,
  actor: VerificationActor,
  reason: AgentPauseReason,
  until: Date | null,
  now: Date,
  author: 'owner' | 'system',
  extra: Partial<Pick<SettingsRow, 'consecutiveErrors' | 'rateLimitStrikes'>> = {},
) {
  await tx
    .update(agentSettings)
    .set({
      paused: true,
      pauseReason: reason,
      pausedAt: now,
      pausedUntil: until,
      ...extra,
      updatedBy: actorLabel(actor),
      updatedAt: now,
    })
    .where(eq(agentSettings.transport, TRANSPORT))
  await appendTranscript(tx, actor, {
    kind: 'transport_paused',
    author,
    payload: { reason, until: isoOf(until) },
    occurredAt: now,
  })
}

// ---------------------------------------------------------------------------
// Usage (caps)

export type AgentUsage = {
  newContactsToday: number
  newContactsLastHour: number
  messagesLastHour: number
  lastNewContactAt: Date | null
}

export async function loadUsage(tx: Tx, now: Date): Promise<AgentUsage> {
  const dayStart = agentLocalDayStart(now).toISOString()
  const hourAgo = new Date(now.getTime() - AGENT_HOUR_MS).toISOString()
  const [r] = rowsOf<{
    today: number
    last_hour: number
    last_at: string | Date | null
    messages: number
  }>(
    await tx.execute(sql`
      select
        (select count(*)::int from agent_contacts
          where transport = ${TRANSPORT} and first_contacted_at >= ${dayStart}::timestamptz) as today,
        (select count(*)::int from agent_contacts
          where transport = ${TRANSPORT} and first_contacted_at > ${hourAgo}::timestamptz) as last_hour,
        (select max(first_contacted_at) from agent_contacts
          where transport = ${TRANSPORT} and first_contacted_at is not null) as last_at,
        (select count(*)::int from agent_transcript
          where kind in ('outbound_message', 'owner_message_external')
            and occurred_at > ${hourAgo}::timestamptz) as messages`),
  )
  return {
    newContactsToday: Number(r!.today),
    newContactsLastHour: Number(r!.last_hour),
    lastNewContactAt: r!.last_at ? new Date(r!.last_at) : null,
    messagesLastHour: Number(r!.messages),
  }
}

/** Messages we (agent or owner) sent to a venue since its last message. */
export async function unansweredCount(tx: Tx, venueId: string): Promise<number> {
  const [r] = rowsOf<{ n: number }>(
    await tx.execute(sql`
      select count(*)::int as n from agent_transcript t
      where t.venue_id = ${venueId}
        and t.kind in ('outbound_message', 'owner_message_external')
        and t.occurred_at > coalesce(
          (select max(i.occurred_at) from agent_transcript i
            where i.venue_id = ${venueId} and i.kind = 'inbound_message'),
          '-infinity'::timestamptz)`),
  )
  return Number(r!.n)
}

/** The venue, or its contact phone, asked not to be contacted. */
export async function optedOut(tx: Tx, venueId: string, phone: string | null): Promise<boolean> {
  const rows = rowsOf<{ one: number }>(
    await tx.execute(sql`
      select 1 as one from venue_contact_optouts
      where venue_id = ${venueId} or (${phone}::text is not null and phone = ${phone}::text)
      limit 1`),
  )
  return rows.length > 0
}

export async function isNewContact(tx: Tx, phone: string): Promise<boolean> {
  const [c] = await tx
    .select({ first: agentContacts.firstContactedAt })
    .from(agentContacts)
    .where(and(eq(agentContacts.transport, TRANSPORT), eq(agentContacts.phone, phone)))
  return !c?.first
}

// ---------------------------------------------------------------------------
// Conversations

export type ConversationRow = typeof agentConversations.$inferSelect & {
  venueSlug: string
  venueName: string
  inquiryStatus: InquiryStatus
}

const conversationColumns = {
  conv: agentConversations,
  venueSlug: venues.slug,
  venueName: venues.displayName,
  inquiryStatus: venueInquiries.status,
}

export async function loadConversation(tx: Tx, id: string, lock = false): Promise<ConversationRow> {
  if (lock) {
    await tx
      .select({ id: agentConversations.id })
      .from(agentConversations)
      .where(eq(agentConversations.id, id))
      .for('update')
  }
  const [r] = await tx
    .select(conversationColumns)
    .from(agentConversations)
    .innerJoin(venues, eq(venues.id, agentConversations.venueId))
    .innerJoin(venueInquiries, eq(venueInquiries.id, agentConversations.inquiryId))
    .where(eq(agentConversations.id, id))
  if (!r) throw notFound('Conversation')
  return {
    ...r.conv,
    venueSlug: r.venueSlug,
    venueName: r.venueName,
    inquiryStatus: r.inquiryStatus as InquiryStatus,
  }
}

export function stateOf(c: ConversationRow): AgentConversationState {
  return {
    status: c.status as AgentConversationStatus,
    controller: c.controller as AgentController,
    slots: c.slots as AgentSlots,
    askCounts: c.askCounts as Partial<Record<AgentSlot, number>>,
    questionTurns: c.questionTurns,
    handoffReason: c.handoffReason as AgentHandoffReason | null,
  }
}

const OPEN: readonly AgentConversationStatus[] = ['active', 'needs_human']

/** Writes a new state; a conversation that stops being open gets its end time. */
export async function saveState(
  tx: Tx,
  c: ConversationRow,
  s: AgentConversationState,
  now: Date,
  extra: Partial<typeof agentConversations.$inferInsert> = {},
) {
  const open = OPEN.includes(s.status)
  await tx
    .update(agentConversations)
    .set({
      status: s.status,
      controller: s.controller,
      slots: s.slots,
      askCounts: s.askCounts,
      questionTurns: s.questionTurns,
      handoffReason: s.handoffReason,
      endedAt: open ? null : (c.endedAt ?? now),
      updatedAt: now,
      ...extra,
    })
    .where(eq(agentConversations.id, c.id))
}

// ---------------------------------------------------------------------------
// Outbox

export type OutboxRow = typeof agentOutbox.$inferSelect

export function outboxDto(o: OutboxRow): AgentOutboxItem {
  return {
    id: o.id,
    conversationId: o.conversationId,
    author: o.author as AgentOutboxItem['author'],
    purpose: o.purpose as AgentMessagePurpose,
    status: o.status as AgentOutboxStatus,
    text: o.text,
    fragments: (o.fragments as string[] | null) ?? null,
    catalogVersion: o.catalogVersion,
    edited: o.originalText !== null,
    notBefore: isoOf(o.notBefore),
    attempts: o.attempts,
    lastError: o.lastError,
    sentAt: isoOf(o.sentAt),
    createdAt: isoOf(o.createdAt)!,
  }
}

export async function pendingOutbox(tx: Tx, conversationId: string): Promise<OutboxRow | null> {
  const [o] = await tx
    .select()
    .from(agentOutbox)
    .where(
      and(
        eq(agentOutbox.conversationId, conversationId),
        inArray(agentOutbox.status, [...PENDING_OUTBOX_STATUSES]),
      ),
    )
    .for('update')
  return o ?? null
}

/**
 * Withdraws the conversation's pending message (draft or queued, not one being sent).
 * `superseded` when a newer message replaces it, `discarded` otherwise.
 */
export async function withdrawPending(
  tx: Tx,
  actor: VerificationActor,
  c: { id: string; venueId: string },
  as: 'superseded' | 'discarded',
  author: 'agent' | 'owner' | 'system',
  reason: string,
  now: Date,
  only?: 'agent',
): Promise<OutboxRow | null> {
  const o = await pendingOutbox(tx, c.id)
  if (!o || o.status === 'sending' || (only && o.author !== only)) return null
  await tx
    .update(agentOutbox)
    .set({ status: as, lastError: reason, updatedAt: now })
    .where(eq(agentOutbox.id, o.id))
  await appendTranscript(tx, actor, {
    kind: as === 'superseded' ? 'draft_superseded' : 'draft_discarded',
    author,
    conversationId: c.id,
    venueId: c.venueId,
    outboxId: o.id,
    payload: { reason, purpose: o.purpose },
    occurredAt: now,
  })
  return o
}

/** When an approved message may go out: openers spread, replies after a reaction time. */
export function notBeforeFor(
  purpose: AgentMessagePurpose,
  id: string,
  now: Date,
  lastInboundAt: Date | null,
  cfg: InquiryAgentConfig,
): Date {
  if (purpose === 'opener') return new Date(now.getTime() + agentOpenerDelayMs(id, cfg))
  if (purpose === 'owner') return now
  const from = lastInboundAt?.getTime() ?? now.getTime()
  return new Date(Math.max(now.getTime(), from + agentReplyDelayMs(id, cfg)))
}

/**
 * Queues an agent message for a conversation: a draft (draft_only) or approved with a
 * human-like delay (auto). A pending agent draft is superseded; a message being sent
 * blocks (the caller retries).
 */
export async function queueAgentMessage(
  tx: Tx,
  actor: VerificationActor,
  c: { id: string; venueId: string; lastInboundAt: Date | null },
  purpose: AgentMessagePurpose,
  rendered: RenderedMessage,
  mode: AgentMode,
  now: Date,
  cfg: InquiryAgentConfig,
): Promise<OutboxRow> {
  const pending = await pendingOutbox(tx, c.id)
  if (pending?.status === 'sending') {
    throw new Error('A message of this conversation is being sent; retry the turn later')
  }
  if (pending) await withdrawPending(tx, actor, c, 'superseded', 'agent', 'newer_turn', now)
  const id = uuidv7()
  const auto = mode === 'auto'
  const [row] = await tx
    .insert(agentOutbox)
    .values({
      id,
      conversationId: c.id,
      venueId: c.venueId,
      author: 'agent',
      purpose,
      status: auto ? 'approved' : 'draft',
      text: rendered.text,
      fragments: rendered.fragments,
      catalogVersion: rendered.catalogVersion,
      notBefore: auto ? notBeforeFor(purpose, id, now, c.lastInboundAt, cfg) : null,
      typingMs: agentTypingMs(rendered.text, id, cfg),
      approvedBy: auto ? 'auto' : null,
      approvedAt: auto ? now : null,
      createdBy: actorLabel(actor),
      createdAt: now,
      updatedAt: now,
    })
    .returning()
  await appendTranscript(tx, actor, {
    kind: 'draft_created',
    author: 'agent',
    conversationId: c.id,
    venueId: c.venueId,
    outboxId: id,
    text: rendered.text,
    payload: {
      purpose,
      fragments: rendered.fragments,
      catalogVersion: rendered.catalogVersion,
      mode,
    },
    occurredAt: now,
  })
  if (auto) {
    await appendTranscript(tx, actor, {
      kind: 'draft_approved',
      author: 'system',
      conversationId: c.id,
      venueId: c.venueId,
      outboxId: id,
      payload: { by: 'auto', notBefore: isoOf(row!.notBefore) },
      occurredAt: now,
    })
  }
  return row!
}

export async function latestPending(tx: Tx, ids: string[]) {
  if (ids.length === 0) return new Map<string, OutboxRow>()
  const rows = await tx
    .select()
    .from(agentOutbox)
    .where(
      and(
        inArray(agentOutbox.conversationId, ids),
        inArray(agentOutbox.status, [...PENDING_OUTBOX_STATUSES]),
      ),
    )
    .orderBy(desc(agentOutbox.createdAt))
  return new Map(rows.map((r) => [r.conversationId, r]))
}

export function conversationDto(c: ConversationRow, pending: OutboxRow | null): AgentConversation {
  return {
    id: c.id,
    venueId: c.venueId,
    venueSlug: c.venueSlug,
    venueName: c.venueName,
    inquiryId: c.inquiryId,
    inquiryStatus: c.inquiryStatus,
    transport: c.transport as AgentTransport,
    contactPhone: c.contactPhone,
    status: c.status as AgentConversationStatus,
    controller: c.controller as AgentController,
    handoffReason: c.handoffReason as AgentHandoffReason | null,
    slots: c.slots as AgentSlots,
    questionTurns: c.questionTurns,
    lastInboundAt: isoOf(c.lastInboundAt),
    lastOutboundAt: isoOf(c.lastOutboundAt),
    pendingMessage: pending ? outboxDto(pending) : null,
    createdAt: isoOf(c.createdAt)!,
    updatedAt: isoOf(c.updatedAt)!,
  }
}

export { OPEN as OPEN_STATUSES }
