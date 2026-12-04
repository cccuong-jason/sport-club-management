import type {
  AgentConversation,
  AgentConversationDetail,
  AgentConversationQuery,
  AgentConversationStatus,
  AgentMessagePurpose,
  AgentMode,
  AgentOutboxItem,
  AgentSettings,
  AgentTranscriptEntry,
  ApproveDraftInput,
  ObservationField,
  OwnerMessageInput,
  UpdateAgentSettingsInput,
} from '@scm/contract'
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  agentConversations,
  agentFactEvidence,
  agentOutbox,
  agentSettings,
  agentTranscript,
} from '../../db/inquiry-agent-schema'
import { observations, venues } from '../../db/venue-schema'
import { assertId, notFound } from '../../repositories/guards'
import { VerificationError } from '../../venue-verification/domain/errors'
import { finishAgentInquiry } from '../../venue-verification/repository/inquiries'
import {
  actorLabel,
  withVerificationWriter,
  type VerificationActor,
} from '../../venue-verification/repository/tx'
import { agentTypingMs, effectiveAgentCaps, type AgentConversationState } from '../domain'
import {
  agentCfg,
  agentClock,
  appendTranscript,
  autoResume,
  conversationDto,
  inquiryOpts,
  isoOf,
  latestPending,
  loadConversation,
  loadSettings,
  loadUsage,
  notBeforeFor,
  optedOut,
  outboxDto,
  pauseTransport,
  pendingOutbox,
  saveState,
  stateOf,
  TRANSPORT,
  withdrawPending,
  type AgentOptions,
  type ConversationRow,
} from './shared'
import { uuidv7 } from '../../db/uuidv7'

type OwnerOptions = AgentOptions & { killSwitch?: boolean }

// ---------------------------------------------------------------------------
// Settings

async function settingsDto(tx: Tx, now: Date, opts: OwnerOptions): Promise<AgentSettings> {
  const s = await loadSettings(tx)
  const caps = effectiveAgentCaps(s.accountStartedAt, now, agentCfg(opts))
  const usage = await loadUsage(tx, now)
  return {
    transport: TRANSPORT,
    mode: s.mode as AgentMode,
    paused: s.paused,
    pauseReason: s.pauseReason as AgentSettings['pauseReason'],
    pausedAt: isoOf(s.pausedAt),
    pausedUntil: isoOf(s.pausedUntil),
    consecutiveErrors: s.consecutiveErrors,
    accountStartedAt: isoOf(s.accountStartedAt),
    lastSentAt: isoOf(s.lastSentAt),
    killSwitch: opts.killSwitch ?? false,
    usage: {
      newContactsToday: usage.newContactsToday,
      newContactsLastHour: usage.newContactsLastHour,
      messagesLastHour: usage.messagesLastHour,
      caps: {
        newContactsPerDay: caps.newContactsPerDay,
        newContactsPerHour: caps.newContactsPerHour,
        messagesPerHour: caps.messagesPerHour,
      },
      warmupDay: caps.warmupDay,
    },
    updatedAt: isoOf(s.updatedAt)!,
  }
}

export async function getAgentSettings(
  db: Database,
  actor: VerificationActor,
  opts: OwnerOptions = {},
): Promise<AgentSettings> {
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, (tx) => settingsDto(tx, now, opts))
}

/** Switches the mode or (re)starts the warm-up. Each change is in the transcript. */
export async function updateAgentSettings(
  db: Database,
  actor: VerificationActor,
  input: UpdateAgentSettingsInput,
  opts: OwnerOptions = {},
): Promise<AgentSettings> {
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const s = await loadSettings(tx, true)
    if (input.mode && input.mode !== s.mode) {
      await tx
        .update(agentSettings)
        .set({ mode: input.mode, updatedBy: actorLabel(actor), updatedAt: now })
        .where(eq(agentSettings.transport, TRANSPORT))
      await appendTranscript(tx, actor, {
        kind: 'mode_changed',
        author: 'owner',
        payload: { from: s.mode, to: input.mode },
        occurredAt: now,
      })
    }
    if (input.accountStartedAt) {
      const at = new Date(input.accountStartedAt)
      await tx
        .update(agentSettings)
        .set({ accountStartedAt: at, updatedBy: actorLabel(actor), updatedAt: now })
        .where(eq(agentSettings.transport, TRANSPORT))
      await appendTranscript(tx, actor, {
        kind: 'warmup_set',
        author: 'owner',
        payload: { accountStartedAt: at.toISOString() },
        occurredAt: now,
      })
    }
    return settingsDto(tx, now, opts)
  })
}

/** Pause all sending until resumed (the database kill switch). Idempotent. */
export async function pauseAgent(
  db: Database,
  actor: VerificationActor,
  opts: OwnerOptions = {},
): Promise<AgentSettings> {
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const s = await loadSettings(tx, true)
    if (!(s.paused && s.pauseReason === 'owner')) {
      await pauseTransport(tx, actor, 'owner', null, now, 'owner')
    }
    return settingsDto(tx, now, opts)
  })
}

/** Resumes sending, whatever paused it (also a block or a lost session, once fixed). */
export async function resumeAgent(
  db: Database,
  actor: VerificationActor,
  opts: OwnerOptions = {},
): Promise<AgentSettings> {
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const s = await autoResume(tx, actor, await loadSettings(tx, true), now)
    if (s.paused) {
      await tx
        .update(agentSettings)
        .set({
          paused: false,
          pauseReason: null,
          pausedAt: null,
          pausedUntil: null,
          consecutiveErrors: 0,
          updatedBy: actorLabel(actor),
          updatedAt: now,
        })
        .where(eq(agentSettings.transport, TRANSPORT))
      await appendTranscript(tx, actor, {
        kind: 'transport_resumed',
        author: 'owner',
        payload: { after: s.pauseReason },
        occurredAt: now,
      })
    }
    return settingsDto(tx, now, opts)
  })
}

// ---------------------------------------------------------------------------
// Conversations: reads

export async function listAgentConversations(
  db: Database,
  actor: VerificationActor,
  q: Partial<AgentConversationQuery> = {},
): Promise<AgentConversation[]> {
  return withVerificationWriter(db, actor, async (tx) => {
    const where: SQL[] = []
    if (q.status) where.push(eq(agentConversations.status, q.status))
    if (q.venueSlug) where.push(eq(venues.slug, q.venueSlug))
    if (q.pendingApproval !== undefined) {
      const exists = sql`exists (select 1 from agent_outbox o
        where o.conversation_id = ${agentConversations.id} and o.status = 'draft')`
      where.push(q.pendingApproval ? exists : sql`not ${exists}`)
    }
    const rows = await tx
      .select({ id: agentConversations.id })
      .from(agentConversations)
      .innerJoin(venues, eq(venues.id, agentConversations.venueId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(agentConversations.updatedAt), desc(agentConversations.id))
      .limit(q.limit ?? 50)
    const convs = await Promise.all(rows.map((r) => loadConversation(tx, r.id)))
    const pending = await latestPending(
      tx,
      convs.map((c) => c.id),
    )
    return convs.map((c) => conversationDto(c, pending.get(c.id) ?? null))
  })
}

export async function getAgentConversation(
  db: Database,
  actor: VerificationActor,
  conversationId: string,
): Promise<AgentConversationDetail> {
  assertId(conversationId, 'Conversation')
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId)
    const pending = await latestPending(tx, [c.id])
    const transcript = await tx
      .select()
      .from(agentTranscript)
      .where(eq(agentTranscript.conversationId, c.id))
      .orderBy(asc(agentTranscript.occurredAt), asc(agentTranscript.id))
    const facts = await tx
      .select({
        observationId: observations.id,
        field: observations.field,
        value: observations.value,
        transcriptId: agentFactEvidence.transcriptId,
      })
      .from(agentFactEvidence)
      .innerJoin(observations, eq(observations.id, agentFactEvidence.observationId))
      .innerJoin(agentTranscript, eq(agentTranscript.id, agentFactEvidence.transcriptId))
      .where(eq(agentTranscript.conversationId, c.id))
      .orderBy(asc(observations.field), asc(observations.id))
    const byObservation = new Map<
      string,
      { observationId: string; field: ObservationField; value: unknown; transcriptIds: string[] }
    >()
    for (const f of facts) {
      const e = byObservation.get(f.observationId) ?? {
        observationId: f.observationId,
        field: f.field as ObservationField,
        value: f.value,
        transcriptIds: [],
      }
      e.transcriptIds.push(f.transcriptId)
      byObservation.set(f.observationId, e)
    }
    return {
      ...conversationDto(c, pending.get(c.id) ?? null),
      transcript: transcript.map<AgentTranscriptEntry>((t) => ({
        id: t.id,
        kind: t.kind as AgentTranscriptEntry['kind'],
        author: t.author as AgentTranscriptEntry['author'],
        text: t.text,
        actor: t.actor,
        payload: t.payload as Record<string, never>,
        occurredAt: isoOf(t.occurredAt)!,
      })),
      facts: [...byObservation.values()].map((f) => ({
        ...f,
        value: f.value as never,
      })),
    }
  })
}

// ---------------------------------------------------------------------------
// Drafts

async function lockOutbox(tx: Tx, id: string) {
  const [o] = await tx.select().from(agentOutbox).where(eq(agentOutbox.id, id)).for('update')
  if (!o) throw notFound('Draft')
  return o
}

/**
 * The owner approves a draft, optionally with edited text (kept with the agent's original).
 * The message is then queued: the throttled sender sends it within the caps. Refusals:
 * `agent_draft_not_pending` (not a draft), `venue_do_not_contact`,
 * `agent_conversation_not_open` (closed by the owner).
 */
export async function approveAgentDraft(
  db: Database,
  actor: VerificationActor,
  draftId: string,
  input: ApproveDraftInput,
  opts: OwnerOptions = {},
): Promise<AgentOutboxItem> {
  assertId(draftId, 'Draft')
  const now = agentClock(opts)
  const cfg = agentCfg(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const o = await lockOutbox(tx, draftId)
    const c = await loadConversation(tx, o.conversationId, true)
    if (o.status !== 'draft') {
      throw new VerificationError('agent_draft_not_pending', `Message is ${o.status}`)
    }
    if (c.status === 'closed') {
      throw new VerificationError('agent_conversation_not_open', 'The conversation is closed')
    }
    if (o.purpose !== 'opt_out_ack' && (await optedOut(tx, c.venueId, c.contactPhone))) {
      throw new VerificationError('venue_do_not_contact', 'The venue asked not to be contacted')
    }
    const edited = input.text !== undefined && input.text !== o.text
    const text = edited ? input.text! : o.text
    const [row] = await tx
      .update(agentOutbox)
      .set({
        status: 'approved',
        text,
        originalText: edited ? (o.originalText ?? o.text) : o.originalText,
        typingMs: agentTypingMs(text, o.id, cfg),
        notBefore: notBeforeFor(o.purpose as AgentMessagePurpose, o.id, now, c.lastInboundAt, cfg),
        approvedBy: actorLabel(actor),
        approvedAt: now,
        updatedAt: now,
      })
      .where(eq(agentOutbox.id, o.id))
      .returning()
    if (edited) {
      await appendTranscript(tx, actor, {
        kind: 'draft_edited',
        author: 'owner',
        conversationId: c.id,
        venueId: c.venueId,
        outboxId: o.id,
        text,
        payload: { before: o.text },
        occurredAt: now,
      })
    }
    await appendTranscript(tx, actor, {
      kind: 'draft_approved',
      author: 'owner',
      conversationId: c.id,
      venueId: c.venueId,
      outboxId: o.id,
      payload: { by: actorLabel(actor), edited, notBefore: isoOf(row!.notBefore) },
      occurredAt: now,
    })
    return outboxDto(row!)
  })
}

/**
 * The owner discards a draft or a queued message that is not being sent. Discarding a
 * conversation's opener (nothing reached the venue yet) closes the conversation and
 * cancels its inquiry.
 */
export async function discardAgentDraft(
  db: Database,
  actor: VerificationActor,
  draftId: string,
  opts: OwnerOptions = {},
): Promise<AgentOutboxItem> {
  assertId(draftId, 'Draft')
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const o = await lockOutbox(tx, draftId)
    const c = await loadConversation(tx, o.conversationId, true)
    if (o.status !== 'draft' && o.status !== 'approved') {
      throw new VerificationError('agent_draft_not_pending', `Message is ${o.status}`)
    }
    const [row] = await tx
      .update(agentOutbox)
      .set({ status: 'discarded', lastError: 'owner', updatedAt: now })
      .where(eq(agentOutbox.id, o.id))
      .returning()
    await appendTranscript(tx, actor, {
      kind: 'draft_discarded',
      author: 'owner',
      conversationId: c.id,
      venueId: c.venueId,
      outboxId: o.id,
      payload: { reason: 'owner', purpose: o.purpose },
      occurredAt: now,
    })
    if (c.inquiryStatus === 'draft' && (c.status === 'active' || c.status === 'needs_human')) {
      await closeConversationTx(tx, actor, c, 'opener_discarded', now, opts)
    }
    return outboxDto(row!)
  })
}

/**
 * Queues the owner's own message. It replaces a pending draft, needs no approval (the
 * owner wrote it) and still goes through the sender's caps and quiet hours. The owner now
 * speaks in this conversation: the agent stops drafting until resumed.
 */
export async function queueOwnerMessage(
  db: Database,
  actor: VerificationActor,
  conversationId: string,
  input: OwnerMessageInput,
  opts: OwnerOptions = {},
): Promise<AgentOutboxItem> {
  assertId(conversationId, 'Conversation')
  const now = agentClock(opts)
  const cfg = agentCfg(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId, true)
    if (await optedOut(tx, c.venueId, c.contactPhone)) {
      throw new VerificationError('venue_do_not_contact', 'The venue asked not to be contacted')
    }
    // Any other finished conversation stays the thread with the venue (its replies are still
    // recorded); a number that is not the venue's is never written to again.
    if (c.status === 'wrong_number') {
      throw new VerificationError('agent_conversation_not_open', 'The number is not the venue')
    }
    const pending = await pendingOutbox(tx, c.id)
    if (pending?.status === 'sending') {
      throw new VerificationError('agent_draft_not_pending', 'A message is being sent')
    }
    if (pending) await withdrawPending(tx, actor, c, 'superseded', 'owner', 'owner_message', now)
    const id = uuidv7()
    const [row] = await tx
      .insert(agentOutbox)
      .values({
        id,
        conversationId: c.id,
        venueId: c.venueId,
        author: 'owner',
        purpose: 'owner',
        status: 'approved',
        text: input.text,
        notBefore: now,
        typingMs: agentTypingMs(input.text, id, cfg),
        approvedBy: actorLabel(actor),
        approvedAt: now,
        createdBy: actorLabel(actor),
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    await appendTranscript(tx, actor, {
      kind: 'draft_created',
      author: 'owner',
      conversationId: c.id,
      venueId: c.venueId,
      outboxId: id,
      text: input.text,
      payload: { purpose: 'owner' },
      occurredAt: now,
    })
    await appendTranscript(tx, actor, {
      kind: 'draft_approved',
      author: 'owner',
      conversationId: c.id,
      venueId: c.venueId,
      outboxId: id,
      payload: { by: actorLabel(actor), notBefore: now.toISOString() },
      occurredAt: now,
    })
    if (c.controller === 'agent' && (c.status === 'active' || c.status === 'needs_human')) {
      await saveState(tx, c, { ...stateOf(c), controller: 'owner' }, now)
      await appendTranscript(tx, actor, {
        kind: 'taken_over',
        author: 'owner',
        conversationId: c.id,
        venueId: c.venueId,
        payload: { via: 'owner_message' },
        occurredAt: now,
      })
    }
    return outboxDto(row!)
  })
}

function requireOpen(c: ConversationRow) {
  if (c.status !== 'active' && c.status !== 'needs_human') {
    throw new VerificationError('agent_conversation_not_open', `Conversation is ${c.status}`)
  }
}

async function conversationResult(tx: Tx, id: string) {
  const c = await loadConversation(tx, id)
  const pending = await latestPending(tx, [id])
  return conversationDto(c, pending.get(id) ?? null)
}

/** The owner takes over: pending agent drafts are discarded; the agent stops drafting. */
export async function takeOverAgentConversation(
  db: Database,
  actor: VerificationActor,
  conversationId: string,
  opts: OwnerOptions = {},
): Promise<AgentConversation> {
  assertId(conversationId, 'Conversation')
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId, true)
    requireOpen(c)
    await withdrawPending(tx, actor, c, 'discarded', 'owner', 'taken_over', now, 'agent')
    if (c.controller !== 'owner') {
      // A hand-off ends here: the owner is now talking.
      await saveState(
        tx,
        c,
        { ...stateOf(c), status: 'active', controller: 'owner', handoffReason: null },
        now,
      )
      await appendTranscript(tx, actor, {
        kind: 'taken_over',
        author: 'owner',
        conversationId: c.id,
        venueId: c.venueId,
        payload: { via: 'api', after: c.handoffReason },
        occurredAt: now,
      })
    }
    return conversationResult(tx, c.id)
  })
}

/** Hands the conversation back to the agent (after a hand-off or a takeover). */
export async function resumeAgentConversation(
  db: Database,
  actor: VerificationActor,
  conversationId: string,
  opts: OwnerOptions = {},
): Promise<AgentConversation> {
  assertId(conversationId, 'Conversation')
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId, true)
    requireOpen(c)
    if (await optedOut(tx, c.venueId, c.contactPhone)) {
      throw new VerificationError('venue_do_not_contact', 'The venue asked not to be contacted')
    }
    if (c.status !== 'active' || c.controller !== 'agent') {
      const next: AgentConversationState = {
        ...stateOf(c),
        status: 'active',
        controller: 'agent',
        handoffReason: null,
      }
      await saveState(tx, c, next, now)
      await appendTranscript(tx, actor, {
        kind: 'resumed',
        author: 'owner',
        conversationId: c.id,
        venueId: c.venueId,
        payload: { after: c.handoffReason ?? c.controller },
        occurredAt: now,
      })
    }
    return conversationResult(tx, c.id)
  })
}

async function closeConversationTx(
  tx: Tx,
  actor: VerificationActor,
  c: ConversationRow,
  reason: string,
  now: Date,
  opts: OwnerOptions,
) {
  await withdrawPending(tx, actor, c, 'discarded', 'owner', reason, now)
  const answered = Object.values(stateOf(c).slots).includes('answered')
  await saveState(tx, c, { ...stateOf(c), status: 'closed' }, now)
  await finishAgentInquiry(
    tx,
    actor,
    c.inquiryId,
    answered ? 'answered' : 'cancel',
    now,
    inquiryOpts(opts),
  )
  await appendTranscript(tx, actor, {
    kind: 'conversation_closed',
    author: 'owner',
    conversationId: c.id,
    venueId: c.venueId,
    payload: { reason, answered },
    occurredAt: now,
  })
}

/**
 * Closes an open conversation: answers recorded so far stay (inquiry closed_confirmed);
 * without any, the inquiry is cancelled and its task is not applicable.
 */
export async function closeAgentConversation(
  db: Database,
  actor: VerificationActor,
  conversationId: string,
  opts: OwnerOptions = {},
): Promise<AgentConversation> {
  assertId(conversationId, 'Conversation')
  const now = agentClock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId, true)
    requireOpen(c)
    await closeConversationTx(tx, actor, c, 'owner', now, opts)
    return conversationResult(tx, c.id)
  })
}

/** Open conversation statuses, for callers that filter lists. */
export const OPEN_AGENT_STATUSES: readonly AgentConversationStatus[] = ['active', 'needs_human']
