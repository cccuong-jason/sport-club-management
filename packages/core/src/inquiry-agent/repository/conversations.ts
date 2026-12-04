import type { AgentInboundMessage, AgentMode, ObservationField } from '@scm/contract'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  agentContacts,
  agentConversations,
  agentFactEvidence,
  agentOutbox,
  agentTranscript,
  venueContactOptouts,
} from '../../db/inquiry-agent-schema'
import { observations } from '../../db/venue-schema'
import { DEFAULT_VENUE_TRUTH_CONFIG } from '../../venue-truth/domain'
import { rowsOf } from '../../venue-truth/repository/tx'
import { DAY_MS } from '../../venue-verification/domain/config'
import {
  createAgentInquiryDraft,
  isValidAnswer,
  finishAgentInquiry,
  nextInquiryAttempt,
  recordAgentInquiryAnswers,
  recordAgentInquiryReply,
} from '../../venue-verification/repository/inquiries'
import {
  finishTask,
  holdTask,
  recompute,
  setUnreachable,
  venueContact,
} from '../../venue-verification/repository/shared'
import {
  actorLabel,
  withVerificationWriter,
  type VerificationActor,
} from '../../venue-verification/repository/tx'
import {
  AGENT_CATALOG,
  agentStaleAt,
  answeredSlots,
  decideAgentTurn,
  effectiveAgentCaps,
  isAgentPaused,
  openAgentConversation,
  pendingAgentSlots,
  renderAgentMessage,
  staleAgentConversation,
  type AgentCatalog,
  type AgentReader,
  type AgentReading,
  type AgentReplyPlan,
  type AgentTurnLine,
} from '../domain'
import {
  agentCfg,
  agentClock,
  appendTranscript,
  autoResume,
  inquiryOpts,
  loadConversation,
  loadSettings,
  loadUsage,
  optedOut,
  queueAgentMessage,
  saveState,
  stateOf,
  TRANSPORT,
  unansweredCount,
  verificationCfg,
  withdrawPending,
  type AgentOptions,
  type ConversationRow,
} from './shared'

/** A task is held this long while its opener waits for approval and sending. */
const OPENER_HOLD_MS = 7 * DAY_MS

export type StartResult = {
  started: number
  finishedTasks: number
  skipped: 'kill_switch' | 'paused' | 'daily_budget' | null
}

/**
 * Starts conversations for venues worth asking (service, worker). Takes zalo_inquiry tasks
 * by priority, like the ADR 0028 dispatcher, within today's new-contact budget (sent today
 * plus openers already waiting). Each start creates the inquiry, the conversation and the
 * opener (a draft in draft_only mode). Venues that opted out, already hold an open
 * conversation or an active inquiry are skipped; a venue with as many unanswered messages
 * as allowed is given up (task no_answer, one unreachable strike).
 */
export async function startAgentConversations(
  db: Database,
  actor: VerificationActor,
  opts: AgentOptions & { killSwitch?: boolean; catalog?: AgentCatalog; limit?: number } = {},
): Promise<StartResult> {
  const now = agentClock(opts)
  const cfg = agentCfg(opts)
  const vcfg = verificationCfg(opts)
  const truthCfg = opts.truthConfig ?? DEFAULT_VENUE_TRUTH_CONFIG
  const cooldown = new Date(now.getTime() - vcfg.inquiry.cooldownDays * DAY_MS)
  const catalog = opts.catalog ?? AGENT_CATALOG
  const result: StartResult = { started: 0, finishedTasks: 0, skipped: null }
  if (opts.killSwitch) return { ...result, skipped: 'kill_switch' }

  const budget = await withVerificationWriter(db, actor, async (tx) => {
    const s = await loadSettings(tx)
    if (isAgentPaused(s, now)) return { paused: true, mode: s.mode as AgentMode, left: 0 }
    const caps = effectiveAgentCaps(s.accountStartedAt, now, cfg)
    const usage = await loadUsage(tx, now)
    const [w] = rowsOf<{ n: number }>(
      await tx.execute(sql`
        select count(*)::int as n from agent_outbox
        where purpose = 'opener' and status in ('draft', 'approved', 'sending')`),
    )
    return {
      paused: false,
      mode: s.mode as AgentMode,
      left: caps.newContactsPerDay - usage.newContactsToday - Number(w!.n),
    }
  })
  if (budget.paused) return { ...result, skipped: 'paused' }
  const limit = Math.min(budget.left, opts.limit ?? cfg.startPerRun)
  if (limit <= 0) return { ...result, skipped: 'daily_budget' }

  // Finished (skipped) tasks do not count against the limit, but bound the loop.
  for (let i = 0; result.started < limit && i < limit * 5; i++) {
    const outcome = await withVerificationWriter(db, actor, async (tx) => {
      const [picked] = rowsOf<{ id: string; venue_id: string }>(
        await tx.execute(sql`
          select t.id, t.venue_id from verification_tasks t
          join venues v on v.id = t.venue_id
          where t.kind = 'zalo_inquiry'
            and (t.status = 'open' or (t.status = 'claimed' and t.claim_expires_at <= ${now.toISOString()}::timestamptz))
            and t.priority >= ${vcfg.inquiry.minPriority}
            and v.phone_unreachable_count < ${truthCfg.unreachableLimit}
            and not exists (
              select 1 from venue_inquiries q where q.venue_id = t.venue_id and q.status in ('draft', 'sent'))
            and not exists (
              select 1 from agent_conversations c
              where c.venue_id = t.venue_id and c.status in ('active', 'needs_human'))
            and not exists (select 1 from venue_contact_optouts o where o.venue_id = t.venue_id)
            -- A conversation of another task inside the cooldown: not again so soon (the
            -- task's own retries after no reply are allowed).
            and not exists (
              select 1 from agent_conversations c join venue_inquiries q on q.id = c.inquiry_id
              where c.venue_id = t.venue_id and q.task_id is distinct from t.id
                and c.created_at > ${cooldown.toISOString()}::timestamptz)
          order by t.priority desc, t.created_at asc, t.id asc
          limit 1
          for update of t skip locked`),
      )
      if (!picked) return 'none' as const
      const attempt = await nextInquiryAttempt(tx, picked.id)
      if (attempt > vcfg.inquiry.maxAttempts) {
        await finishTask(tx, picked.id, 'no_answer', now)
        return 'finished' as const
      }
      const phone = await venueContact(tx, picked.venue_id, 'zalo')
      if (!phone || (await optedOut(tx, picked.venue_id, phone))) {
        await finishTask(tx, picked.id, 'not_applicable', now)
        return 'finished' as const
      }
      const unanswered = await unansweredCount(tx, picked.venue_id)
      if (unanswered >= cfg.maxUnansweredPerVenue) {
        await finishTask(tx, picked.id, 'no_answer', now)
        await setUnreachable(tx, picked.venue_id, 'increment')
        await recompute(tx, picked.venue_id, now, [], opts.truthConfig)
        return 'finished' as const
      }
      const { inquiryId, recipient } = await createAgentInquiryDraft(
        tx,
        actor,
        { venueId: picked.venue_id, taskId: picked.id, attempt, catalogVersion: catalog.version },
        now,
      )
      const opener = unanswered > 0 ? 'followup' : 'first'
      const open = openAgentConversation(opener)
      const [conv] = await tx
        .insert(agentConversations)
        .values({
          venueId: picked.venue_id,
          inquiryId,
          transport: TRANSPORT,
          contactPhone: recipient,
          status: open.state.status,
          controller: open.state.controller,
          slots: open.state.slots,
          askCounts: open.state.askCounts,
          questionTurns: open.state.questionTurns,
          opener,
          catalogVersion: catalog.version,
          createdBy: actorLabel(actor),
          createdAt: now,
          updatedAt: now,
        })
        .returning()
      await appendTranscript(tx, actor, {
        kind: 'conversation_started',
        author: 'system',
        conversationId: conv!.id,
        venueId: picked.venue_id,
        payload: { inquiryId, taskId: picked.id, attempt, opener },
        occurredAt: now,
      })
      const loaded = await loadConversation(tx, conv!.id)
      await draftReply(tx, actor, loaded, open.reply, budget.mode, now, opts, catalog)
      await holdTask(
        tx,
        picked.id,
        actorLabel(actor),
        new Date(now.getTime() + OPENER_HOLD_MS),
        now,
      )
      return 'started' as const
    })
    if (outcome === 'none') break
    if (outcome === 'started') result.started++
    else result.finishedTasks++
  }
  return result
}

/** Renders a reply plan with the catalog and queues it (draft or approved). */
async function draftReply(
  tx: Tx,
  actor: VerificationActor,
  c: ConversationRow,
  plan: AgentReplyPlan,
  mode: AgentMode,
  now: Date,
  opts: AgentOptions,
  catalog: AgentCatalog,
) {
  const [turn] = rowsOf<{ n: number }>(
    await tx.execute(
      sql`select count(*)::int as n from agent_outbox where conversation_id = ${c.id}`,
    ),
  )
  const rendered = renderAgentMessage(
    plan,
    { conversationId: c.id, turn: Number(turn!.n), venueName: c.venueName },
    catalog,
  )
  return queueAgentMessage(
    tx,
    actor,
    { id: c.id, venueId: c.venueId, lastInboundAt: c.lastInboundAt },
    plan.purpose,
    rendered,
    mode,
    now,
    agentCfg(opts),
  )
}

export type InboundResult = {
  status: 'recorded' | 'duplicate' | 'ignored'
  conversationId: string | null
}

/**
 * Records a message the listener saw (service, worker). Only threads with a contact the
 * agent messaged are stored: anything else (the owner's personal chats) is ignored and
 * never written. A venue message moves the inquiry to `replied`; the owner typing on their
 * phone is logged and takes the conversation over, so the agent never talks over them.
 * Replays of the same provider message are recorded once.
 */
export async function recordAgentInboundMessage(
  db: Database,
  actor: VerificationActor,
  input: AgentInboundMessage,
  opts: AgentOptions = {},
): Promise<InboundResult> {
  const now = agentClock(opts)
  const at = new Date(input.occurredAt)
  return withVerificationWriter(db, actor, async (tx) => {
    const [contact] = await tx
      .select({ phone: agentContacts.phone })
      .from(agentContacts)
      .where(
        and(
          eq(agentContacts.transport, input.transport),
          eq(agentContacts.providerUserId, input.providerUserId),
        ),
      )
    if (!contact) return { status: 'ignored', conversationId: null }
    const [latest] = await tx
      .select({ id: agentConversations.id })
      .from(agentConversations)
      .where(eq(agentConversations.contactPhone, contact.phone))
      .orderBy(desc(agentConversations.createdAt))
      .limit(1)
    if (!latest) return { status: 'ignored', conversationId: null }
    const c = await loadConversation(tx, latest.id, true)
    const key = `in:${input.transport}:${input.providerMessageId}`

    if (input.fromSelf) {
      // Our own send echoed back by the listener (possibly before the send committed).
      const [ours] = await tx
        .select({ id: agentOutbox.id })
        .from(agentOutbox)
        .where(
          and(
            eq(agentOutbox.conversationId, c.id),
            sql`(${agentOutbox.providerMessageId} = ${input.providerMessageId}
              or (${agentOutbox.status} = 'sending' and ${agentOutbox.text} = ${input.text}))`,
          ),
        )
        .limit(1)
      if (ours) return { status: 'duplicate', conversationId: c.id }
      const id = await appendTranscript(tx, actor, {
        kind: 'owner_message_external',
        author: 'owner',
        conversationId: c.id,
        venueId: c.venueId,
        text: input.text,
        providerMessageId: input.providerMessageId,
        idempotencyKey: key,
        occurredAt: at,
      })
      if (!id) return { status: 'duplicate', conversationId: c.id }
      await tx
        .update(agentConversations)
        .set({ lastOutboundAt: at, updatedAt: now })
        .where(eq(agentConversations.id, c.id))
      if ((c.status === 'active' || c.status === 'needs_human') && c.controller === 'agent') {
        await withdrawPending(tx, actor, c, 'discarded', 'owner', 'owner_typing', now, 'agent')
        await saveState(tx, c, { ...stateOf(c), controller: 'owner' }, now, { lastOutboundAt: at })
        await appendTranscript(tx, actor, {
          kind: 'taken_over',
          author: 'owner',
          conversationId: c.id,
          venueId: c.venueId,
          payload: { via: 'phone' },
          occurredAt: now,
        })
      }
      return { status: 'recorded', conversationId: c.id }
    }

    const id = await appendTranscript(tx, actor, {
      kind: 'inbound_message',
      author: 'venue',
      conversationId: c.id,
      venueId: c.venueId,
      text: input.text,
      providerMessageId: input.providerMessageId,
      idempotencyKey: key,
      occurredAt: at,
    })
    if (!id) return { status: 'duplicate', conversationId: c.id }
    await tx
      .update(agentConversations)
      .set({
        lastInboundAt: sql`greatest(${agentConversations.lastInboundAt}, ${at.toISOString()}::timestamptz)`,
        updatedAt: now,
      })
      .where(eq(agentConversations.id, c.id))
    await recordAgentInquiryReply(
      tx,
      actor,
      c.inquiryId,
      { providerReplyId: input.providerMessageId, text: input.text, receivedAt: at },
      now,
    )
    return { status: 'recorded', conversationId: c.id }
  })
}

export type TurnsResult = { read: number; replies: number; handoffs: number; failed: number }

type Unread = { id: string; conversationId: string; text: string; occurredAt: Date }

/**
 * Reads the venues' new messages (service, worker). Each conversation's unread messages are
 * read together, outside any transaction (the model may be slow); the decision is then
 * applied under the conversation row lock, and each message is marked read with an
 * idempotency key, so a retried or concurrent run applies a turn once. A reader outage
 * leaves the messages unread for the next run.
 */
export async function processAgentTurns(
  db: Database,
  actor: VerificationActor,
  reader: AgentReader,
  opts: AgentOptions & { catalog?: AgentCatalog; limit?: number } = {},
): Promise<TurnsResult> {
  const now = agentClock(opts)
  const result: TurnsResult = { read: 0, replies: 0, handoffs: 0, failed: 0 }
  const limit = opts.limit ?? 20
  const unread = await withVerificationWriter(db, actor, async (tx) =>
    rowsOf<{ id: string; conversation_id: string; text: string; occurred_at: string | Date }>(
      await tx.execute(sql`
        select t.id, t.conversation_id, t.text, t.occurred_at from agent_transcript t
        where t.kind = 'inbound_message'
          and not exists (
            select 1 from agent_transcript r where r.idempotency_key = 'read:' || t.id::text)
        order by t.occurred_at asc, t.id asc
        limit ${Math.max(1, limit * 10)}`),
    ).map<Unread>((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      text: r.text,
      occurredAt: new Date(r.occurred_at),
    })),
  )
  const byConversation = new Map<string, Unread[]>()
  for (const u of unread) {
    const list = byConversation.get(u.conversationId) ?? []
    list.push(u)
    byConversation.set(u.conversationId, list)
  }
  for (const [conversationId, messages] of [...byConversation].slice(0, limit)) {
    try {
      const r = await readTurn(db, actor, conversationId, messages, reader, now, opts)
      if (!r) continue
      result.read++
      if (r.reply) result.replies++
      if (r.handoff) result.handoffs++
    } catch {
      // A reader outage or a race: the messages stay unread and are read next time.
      result.failed++
    }
  }
  return result
}

const SILENT: readonly string[] = ['opted_out', 'wrong_number', 'closed']

async function readTurn(
  db: Database,
  actor: VerificationActor,
  conversationId: string,
  messages: Unread[],
  reader: AgentReader,
  now: Date,
  opts: AgentOptions & { catalog?: AgentCatalog },
) {
  const cfg = agentCfg(opts)
  const ctx = await withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId)
    const history = await tx
      .select({
        kind: agentTranscript.kind,
        text: agentTranscript.text,
        at: agentTranscript.occurredAt,
        id: agentTranscript.id,
      })
      .from(agentTranscript)
      .where(
        and(
          eq(agentTranscript.conversationId, conversationId),
          inArray(agentTranscript.kind, [
            'inbound_message',
            'outbound_message',
            'owner_message_external',
          ]),
        ),
      )
      .orderBy(desc(agentTranscript.occurredAt))
      .limit(30)
    return { c, history: history.reverse() }
  })
  const newIds = new Set(messages.map((m) => m.id))
  const lines = (rows: typeof ctx.history) =>
    rows.map<AgentTurnLine>((h) => ({
      author:
        h.kind === 'inbound_message' ? 'venue' : h.kind === 'outbound_message' ? 'agent' : 'owner',
      text: h.text ?? '',
      at: h.at.toISOString(),
    }))
  let reading: AgentReading | null = null
  if (!SILENT.includes(ctx.c.status)) {
    reading = await reader.read({
      venueName: ctx.c.venueName,
      history: lines(ctx.history.filter((h) => !newIds.has(h.id))),
      newMessages: lines(ctx.history.filter((h) => newIds.has(h.id))),
      pendingSlots: pendingAgentSlots(stateOf(ctx.c).slots),
    })
    if (!reading) throw new Error('No reader answered')
  }
  const observedAt = messages[messages.length - 1]!.occurredAt

  return withVerificationWriter(db, actor, async (tx) => {
    const c = await loadConversation(tx, conversationId, true)
    const s = await loadSettings(tx)
    let claimed = false
    for (const m of messages) {
      const id = await appendTranscript(tx, actor, {
        kind: 'turn_read',
        author: 'system',
        conversationId: c.id,
        venueId: c.venueId,
        payload: reading
          ? {
              messageId: m.id,
              reader: reading.reader,
              intent: reading.intent,
              fields: reading.answers.map((a) => a.field),
              declined: reading.declined,
            }
          : { messageId: m.id, skipped: c.status },
        idempotencyKey: `read:${m.id}`,
        occurredAt: now,
      })
      if (id) claimed = true
    }
    if (!claimed || !reading) return null

    // Only answers that will become observations settle a slot: an invalid value (a price
    // the normalizer could not read into the contract shape) leaves its slot asked.
    const valid = { ...reading, answers: reading.answers.filter((a) => isValidAnswer(a)) }
    const decided = decideAgentTurn(stateOf(c), valid, cfg)
    let state = decided.state
    if (decided.answers.length > 0) {
      const ids = await recordAgentInquiryAnswers(
        tx,
        actor,
        c.inquiryId,
        decided.answers,
        reading.reader,
        observedAt,
        now,
        inquiryOpts(opts),
      )
      if (ids.length > 0) {
        await tx
          .insert(agentFactEvidence)
          .values(
            ids.flatMap((o) => messages.map((m) => ({ observationId: o, transcriptId: m.id }))),
          )
          .onConflictDoNothing()
        // Slots follow the facts recorded, also when the agent stays silent (handed off,
        // owner in control, completed): closing later must see them as answered.
        const recorded = await tx
          .select({ field: observations.field })
          .from(observations)
          .where(inArray(observations.id, ids))
        const slots = { ...state.slots }
        for (const s of answeredSlots(
          recorded.map((r) => ({ field: r.field as ObservationField, value: null, confidence: 0 })),
        )) {
          slots[s] = 'answered'
        }
        state = { ...state, slots }
      }
    }
    const decision = { ...decided, state }
    if (decision.optOut) {
      await tx
        .insert(venueContactOptouts)
        .values({
          venueId: c.venueId,
          phone: c.contactPhone,
          transcriptId: messages[messages.length - 1]!.id,
          actor: actorLabel(actor),
        })
        .onConflictDoNothing()
      await withdrawPending(tx, actor, c, 'discarded', 'system', 'opted_out', now)
      await appendTranscript(tx, actor, {
        kind: 'opted_out',
        author: 'venue',
        conversationId: c.id,
        venueId: c.venueId,
        payload: { reader: reading.reader },
        occurredAt: now,
      })
    }
    await saveState(tx, c, decision.state, now)
    if (decision.reply) {
      await draftReply(
        tx,
        actor,
        c,
        decision.reply,
        s.mode as AgentMode,
        now,
        opts,
        catalogOf(opts),
      )
    } else if (decision.state.status !== 'active' || decision.handoff) {
      // Handed off or finished without a reply: drop a stale agent draft.
      await withdrawPending(tx, actor, c, 'discarded', 'system', 'turn_without_reply', now, 'agent')
    }
    if (decision.handoff) {
      await appendTranscript(tx, actor, {
        kind: 'handoff',
        author: 'agent',
        conversationId: c.id,
        venueId: c.venueId,
        payload: { reason: decision.handoff },
        occurredAt: now,
      })
    }
    const finish =
      decision.finishInquiry ??
      (decision.optOut ? (hasAnswers(decision.state.slots) ? 'answered' : 'cancel') : null)
    if (finish) {
      await finishAgentInquiry(tx, actor, c.inquiryId, finish, now, inquiryOpts(opts))
    }
    if (decision.state.status === 'completed' && c.status !== 'completed') {
      await appendTranscript(tx, actor, {
        kind: 'conversation_completed',
        author: 'agent',
        conversationId: c.id,
        venueId: c.venueId,
        payload: { slots: decision.state.slots },
        occurredAt: now,
      })
    }
    return { reply: decision.reply, handoff: decision.handoff }
  })
}

const catalogOf = (opts: { catalog?: AgentCatalog }) => opts.catalog ?? AGENT_CATALOG
const hasAnswers = (slots: Record<string, string>) => Object.values(slots).includes('answered')

export type SweepResult = {
  stuckFailed: number
  resumed: boolean
  noReply: number
  stale: number
}

/**
 * Housekeeping (service, worker):
 * - a message stuck in `sending` (the worker died mid-send) is failed, never resent, and
 *   the conversation goes to the owner;
 * - an automatic pause whose time is up ends;
 * - a conversation whose opener got no reply within the inquiry SLA ends as `no_reply`
 *   (ADR 0028 schedules the retry; the next one opens with a follow-up);
 * - a conversation the venue stopped answering ends after `staleReplyHours`: completed
 *   with the answers so far, or handed to the owner without any.
 */
export async function sweepAgentConversations(
  db: Database,
  actor: VerificationActor,
  opts: AgentOptions = {},
): Promise<SweepResult> {
  const now = agentClock(opts)
  const cfg = agentCfg(opts)
  const result: SweepResult = { stuckFailed: 0, resumed: false, noReply: 0, stale: 0 }
  const stuckBefore = new Date(now.getTime() - cfg.backoff.sendingStuckMin * 60_000)

  await withVerificationWriter(db, actor, async (tx) => {
    const s = await loadSettings(tx, true)
    if (s.paused && s.pausedUntil && s.pausedUntil.getTime() <= now.getTime()) {
      await autoResume(tx, actor, s, now)
      result.resumed = true
    }
    const stuck = await tx
      .select()
      .from(agentOutbox)
      .where(
        and(
          eq(agentOutbox.status, 'sending'),
          sql`${agentOutbox.sendingAt} <= ${stuckBefore.toISOString()}::timestamptz`,
        ),
      )
      .for('update', { skipLocked: true })
    for (const o of stuck) {
      await tx
        .update(agentOutbox)
        .set({ status: 'failed', lastError: 'send_unknown', updatedAt: now })
        .where(eq(agentOutbox.id, o.id))
      await appendTranscript(tx, actor, {
        kind: 'send_failed',
        author: 'system',
        conversationId: o.conversationId,
        venueId: o.venueId,
        outboxId: o.id,
        payload: { class: 'send_unknown', note: 'stuck in sending; never resent' },
        occurredAt: now,
      })
      const c = await loadConversation(tx, o.conversationId, true)
      if (c.status === 'active' || c.status === 'needs_human') {
        await saveState(
          tx,
          c,
          { ...stateOf(c), status: 'needs_human', handoffReason: 'send_failed' },
          now,
        )
        await appendTranscript(tx, actor, {
          kind: 'handoff',
          author: 'system',
          conversationId: c.id,
          venueId: c.venueId,
          payload: { reason: 'send_failed' },
          occurredAt: now,
        })
      }
      result.stuckFailed++
    }
  })

  const quiet = await withVerificationWriter(db, actor, async (tx) =>
    rowsOf<{ id: string; inquiry_status: string }>(
      await tx.execute(sql`
        select c.id, i.status as inquiry_status from agent_conversations c
        join venue_inquiries i on i.id = c.inquiry_id
        where c.status = 'active'
          and (
            (i.status = 'no_reply' and c.last_inbound_at is null)
            or (i.status = 'replied' and c.controller = 'agent'
              and c.last_outbound_at is not null
              and c.last_outbound_at >= coalesce(c.last_inbound_at, '-infinity'::timestamptz)
              and c.last_outbound_at <= ${new Date(now.getTime() - cfg.conversation.staleReplyHours * 3_600_000).toISOString()}::timestamptz)
          )
        order by c.updated_at asc
        limit 200`),
    ),
  )
  for (const q of quiet) {
    const changed = await withVerificationWriter(db, actor, async (tx) => {
      const c = await loadConversation(tx, q.id, true)
      if (c.status !== 'active') return null
      if (c.inquiryStatus === 'no_reply' && !c.lastInboundAt) {
        await withdrawPending(tx, actor, c, 'discarded', 'system', 'no_reply', now)
        await saveState(tx, c, { ...stateOf(c), status: 'no_reply' }, now)
        await appendTranscript(tx, actor, {
          kind: 'conversation_closed',
          author: 'system',
          conversationId: c.id,
          venueId: c.venueId,
          payload: { reason: 'no_reply' },
          occurredAt: now,
        })
        return 'no_reply' as const
      }
      if (
        c.inquiryStatus !== 'replied' ||
        c.controller !== 'agent' ||
        !c.lastOutboundAt ||
        agentStaleAt(c.lastOutboundAt, cfg).getTime() > now.getTime() ||
        (c.lastInboundAt && c.lastInboundAt.getTime() > c.lastOutboundAt.getTime())
      ) {
        return null
      }
      const pending = await tx
        .select({ id: agentOutbox.id })
        .from(agentOutbox)
        .where(
          and(
            eq(agentOutbox.conversationId, c.id),
            inArray(agentOutbox.status, ['draft', 'approved', 'sending']),
          ),
        )
      if (pending.length > 0) return null
      const stale = staleAgentConversation(stateOf(c))
      await saveState(tx, c, stale.state, now)
      if (stale.finishInquiry) {
        await finishAgentInquiry(tx, actor, c.inquiryId, 'answered', now, inquiryOpts(opts))
        await appendTranscript(tx, actor, {
          kind: 'conversation_completed',
          author: 'system',
          conversationId: c.id,
          venueId: c.venueId,
          payload: { reason: 'stale', slots: stale.state.slots },
          occurredAt: now,
        })
      } else {
        await appendTranscript(tx, actor, {
          kind: 'handoff',
          author: 'system',
          conversationId: c.id,
          venueId: c.venueId,
          payload: { reason: stale.handoff },
          occurredAt: now,
        })
      }
      return 'stale' as const
    })
    if (changed === 'no_reply') result.noReply++
    else if (changed === 'stale') result.stale++
  }
  return result
}

/** Conversation ids by contact, newest first (worker diagnostics and tests). */
export async function conversationsForPhone(db: Database, actor: VerificationActor, phone: string) {
  return withVerificationWriter(db, actor, (tx) =>
    tx
      .select({ id: agentConversations.id, status: agentConversations.status })
      .from(agentConversations)
      .where(eq(agentConversations.contactPhone, phone))
      .orderBy(desc(agentConversations.createdAt), asc(agentConversations.id)),
  )
}
