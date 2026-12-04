import type { AgentMessagePurpose, AgentSendBlock } from '@scm/contract'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  agentContacts,
  agentConversations,
  agentOutbox,
  agentSettings,
} from '../../db/inquiry-agent-schema'
import { DAY_MS } from '../../venue-verification/domain/config'
import {
  AGENT_TEMPLATE_ID,
  markAgentInquirySent,
  markAgentInquiryUnreachable,
} from '../../venue-verification/repository/inquiries'
import {
  withVerificationWriter,
  type VerificationActor,
} from '../../venue-verification/repository/tx'
import type { SendResult, VenueMessenger } from '../../venue-verification/messenger'
import { VerificationError } from '../../venue-verification/domain/errors'
import {
  agentFailureAction,
  classifyAgentSendFailure,
  evaluateAgentSend,
  type AgentGateDecision,
} from '../domain'
import type { AgentContactDirectory } from '../messenger'
import {
  agentCfg,
  agentClock,
  appendTranscript,
  autoResume,
  inquiryOpts,
  isNewContact,
  isoOf,
  loadConversation,
  loadSettings,
  loadUsage,
  optedOut,
  pauseTransport,
  saveState,
  stateOf,
  TRANSPORT,
  unansweredCount,
  verificationCfg,
  type AgentOptions,
  type OutboxRow,
} from './shared'

/** A "not on Zalo" lookup is trusted this long; a found account forever. */
const NOT_FOUND_TTL_MS = 30 * DAY_MS

/** The contact directory on agent_contacts (phone -> Zalo account), for the messenger. */
export function agentContactDirectory(
  db: Database,
  actor: VerificationActor,
  opts: { now?: () => Date } = {},
): AgentContactDirectory {
  const now = () => opts.now?.() ?? new Date()
  return {
    lookup: (phone) =>
      withVerificationWriter(db, actor, async (tx) => {
        const [c] = await tx
          .select()
          .from(agentContacts)
          .where(and(eq(agentContacts.transport, TRANSPORT), eq(agentContacts.phone, phone)))
        if (!c) return null
        if (c.providerUserId) return { providerUserId: c.providerUserId }
        return now().getTime() - c.lookedUpAt.getTime() < NOT_FOUND_TTL_MS
          ? { providerUserId: null }
          : null
      }),
    remember: (phone, providerUserId) =>
      withVerificationWriter(db, actor, async (tx) => {
        const at = now()
        await tx
          .insert(agentContacts)
          .values({
            transport: TRANSPORT,
            phone,
            providerUserId,
            lookupStatus: providerUserId ? 'found' : 'not_found',
            lookedUpAt: at,
            createdAt: at,
            updatedAt: at,
          })
          .onConflictDoUpdate({
            target: [agentContacts.transport, agentContacts.phone],
            set: {
              providerUserId,
              lookupStatus: providerUserId ? 'found' : 'not_found',
              lookedUpAt: at,
              updatedAt: at,
            },
          })
      }),
  }
}

export type SendRunResult = {
  sent: number
  failed: number
  /** Why the run stopped early (nothing due is not a block). */
  stopped: AgentSendBlock | 'in_flight' | 'messenger_not_configured' | null
}

/** Blocks that hold every message, not just one: the run stops at the first. */
const GLOBAL_BLOCKS: readonly AgentSendBlock[] = [
  'kill_switch',
  'paused',
  'outside_send_window',
  'messages_per_hour',
]

type Claimed = {
  outbox: OutboxRow
  phone: string
  inquiryId: string
}

/**
 * The throttled sender (service, worker): sends at most `sendPerRun` due messages, one at a
 * time, each through the safety gate. The claim holds the settings row lock, reserves the
 * send slot (`last_sent_at`) and marks the message `sending` before the provider call, so
 * two workers never pass the gate together and a message is never sent twice. A message
 * the gate holds back stays queued; one to an opted-out venue is discarded.
 */
export async function sendDueAgentMessages(
  db: Database,
  actor: VerificationActor,
  messenger: VenueMessenger,
  opts: AgentOptions & { killSwitch?: boolean } = {},
): Promise<SendRunResult> {
  const cfg = agentCfg(opts)
  const result: SendRunResult = { sent: 0, failed: 0, stopped: null }
  if (!messenger.supports('zalo')) return { ...result, stopped: 'messenger_not_configured' }
  for (let i = 0; i < cfg.sendPerRun; i++) {
    const now = agentClock(opts)
    const claim = await claimNext(db, actor, now, opts)
    if ('stopped' in claim) {
      result.stopped = claim.stopped
      break
    }
    let sent: SendResult
    try {
      sent = await messenger.send({
        channel: 'zalo',
        to: claim.phone,
        templateId: AGENT_TEMPLATE_ID,
        templateVersion: claim.outbox.catalogVersion ?? 1,
        params: {},
        trackingId: claim.outbox.id,
        text: claim.outbox.text,
      })
    } catch (e) {
      // Misconfiguration (no transport): put the message back and stop.
      await withVerificationWriter(db, actor, (tx) =>
        tx
          .update(agentOutbox)
          .set({ status: 'approved', sendingAt: null, updatedAt: now })
          .where(eq(agentOutbox.id, claim.outbox.id)),
      )
      if (e instanceof VerificationError) {
        result.stopped = 'messenger_not_configured'
        break
      }
      throw e
    }
    const done = agentClock(opts)
    const ok = await withVerificationWriter(db, actor, (tx) =>
      applySendResult(tx, actor, claim, sent, messenger.id, done, opts),
    )
    if (ok) result.sent++
    else {
      result.failed++
      break
    }
  }
  return result
}

async function claimNext(
  db: Database,
  actor: VerificationActor,
  now: Date,
  opts: AgentOptions & { killSwitch?: boolean },
): Promise<Claimed | { stopped: SendRunResult['stopped'] }> {
  const cfg = agentCfg(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const settings = await autoResume(tx, actor, await loadSettings(tx, true), now)
    const [inFlight] = await tx
      .select({ id: agentOutbox.id })
      .from(agentOutbox)
      .where(eq(agentOutbox.status, 'sending'))
      .limit(1)
    if (inFlight) return { stopped: 'in_flight' as const }
    const candidates = await tx
      .select({
        outbox: agentOutbox,
        phone: agentConversations.contactPhone,
        inquiryId: agentConversations.inquiryId,
      })
      .from(agentOutbox)
      .innerJoin(agentConversations, eq(agentConversations.id, agentOutbox.conversationId))
      .where(eq(agentOutbox.status, 'approved'))
      .orderBy(asc(agentOutbox.notBefore), asc(agentOutbox.createdAt))
      .limit(20)
      .for('update', { of: agentOutbox, skipLocked: true })
    if (candidates.length === 0) return { stopped: null }
    const usage = await loadUsage(tx, now)
    let stop: AgentSendBlock | null = null
    for (const c of candidates) {
      const o = c.outbox
      const decision: AgentGateDecision = evaluateAgentSend(
        {
          now,
          killSwitch: opts.killSwitch ?? false,
          settings: {
            paused: settings.paused,
            pausedUntil: settings.pausedUntil,
            accountStartedAt: settings.accountStartedAt,
            lastSentAt: settings.lastSentAt,
          },
          message: {
            id: o.id,
            purpose: o.purpose as AgentMessagePurpose,
            notBefore: o.notBefore!,
            newContact: await isNewContact(tx, c.phone),
            optedOut: await optedOut(tx, o.venueId, c.phone),
            unanswered: await unansweredCount(tx, o.venueId),
          },
          usage,
        },
        cfg,
      )
      if (decision.allowed) {
        await tx
          .update(agentOutbox)
          .set({ status: 'sending', sendingAt: now, updatedAt: now })
          .where(eq(agentOutbox.id, o.id))
        await tx
          .update(agentSettings)
          .set({ lastSentAt: now, updatedAt: now })
          .where(eq(agentSettings.transport, TRANSPORT))
        return { outbox: o, phone: c.phone, inquiryId: c.inquiryId }
      }
      if (decision.reason === 'do_not_contact') {
        await tx
          .update(agentOutbox)
          .set({ status: 'discarded', lastError: 'do_not_contact', updatedAt: now })
          .where(eq(agentOutbox.id, o.id))
        await appendTranscript(tx, actor, {
          kind: 'draft_discarded',
          author: 'system',
          conversationId: o.conversationId,
          venueId: o.venueId,
          outboxId: o.id,
          payload: { reason: 'do_not_contact' },
          occurredAt: now,
        })
        continue
      }
      if (decision.reason !== 'not_before' && decision.reason !== 'min_gap') {
        // Logged once per message and reason (the gate is asked every run).
        await appendTranscript(tx, actor, {
          kind: 'send_blocked',
          author: 'system',
          conversationId: o.conversationId,
          venueId: o.venueId,
          outboxId: o.id,
          payload: { reason: decision.reason, retryAt: isoOf(decision.retryAt) },
          idempotencyKey: `blocked:${o.id}:${decision.reason}`,
          occurredAt: now,
        })
      }
      if (GLOBAL_BLOCKS.includes(decision.reason)) {
        stop = decision.reason
        break
      }
    }
    return { stopped: stop }
  })
}

/** Records the provider's answer. Returns true when the message went out. */
async function applySendResult(
  tx: Tx,
  actor: VerificationActor,
  claim: Claimed,
  sent: SendResult,
  messengerId: string,
  now: Date,
  opts: AgentOptions,
): Promise<boolean> {
  const cfg = agentCfg(opts)
  const o = claim.outbox
  const c = await loadConversation(tx, o.conversationId, true)
  const settings = await loadSettings(tx, true)
  if (sent.ok) {
    await tx
      .update(agentOutbox)
      .set({
        status: 'sent',
        sentAt: now,
        providerMessageId: sent.providerMessageId,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(agentOutbox.id, o.id))
    await appendTranscript(tx, actor, {
      kind: 'outbound_message',
      author: o.author === 'owner' ? 'owner' : 'agent',
      conversationId: c.id,
      venueId: c.venueId,
      outboxId: o.id,
      text: o.text,
      providerMessageId: sent.providerMessageId,
      payload: {
        purpose: o.purpose,
        fragments: o.fragments ?? null,
        catalogVersion: o.catalogVersion,
        edited: o.originalText !== null,
      },
      idempotencyKey: `out:${o.id}`,
      occurredAt: now,
    })
    await tx
      .update(agentContacts)
      .set({
        firstContactedAt: sql`coalesce(${agentContacts.firstContactedAt}, ${now.toISOString()}::timestamptz)`,
        updatedAt: now,
      })
      .where(and(eq(agentContacts.transport, TRANSPORT), eq(agentContacts.phone, claim.phone)))
    await tx
      .update(agentSettings)
      .set({
        consecutiveErrors: 0,
        rateLimitStrikes: 0,
        lastSentAt: now,
        accountStartedAt: settings.accountStartedAt ?? now,
        updatedAt: now,
      })
      .where(eq(agentSettings.transport, TRANSPORT))
    await tx
      .update(agentConversations)
      .set({ lastOutboundAt: now, updatedAt: now })
      .where(eq(agentConversations.id, c.id))
    if (c.inquiryStatus === 'draft') {
      await markAgentInquirySent(
        tx,
        actor,
        c.inquiryId,
        sent.providerMessageId,
        messengerId,
        now,
        verificationCfg(opts),
      )
    }
    return true
  }

  const cls = classifyAgentSendFailure(sent)
  const action = agentFailureAction(
    cls,
    {
      consecutiveErrors: settings.consecutiveErrors,
      rateLimitStrikes: settings.rateLimitStrikes,
      attempts: o.attempts,
    },
    now,
    cfg,
  )
  const messageStatus = action.message === 'retry' ? 'approved' : 'failed'
  await tx
    .update(agentOutbox)
    .set({
      status: messageStatus,
      attempts: o.attempts + 1,
      lastError: cls,
      sendingAt: null,
      updatedAt: now,
    })
    .where(eq(agentOutbox.id, o.id))
  await appendTranscript(tx, actor, {
    kind: 'send_failed',
    author: 'system',
    conversationId: c.id,
    venueId: c.venueId,
    outboxId: o.id,
    payload: {
      class: cls,
      providerCode: sent.providerCode ?? null,
      attempt: o.attempts + 1,
      outcome: action.message,
    },
    occurredAt: now,
  })
  if (action.pause) {
    await pauseTransport(tx, actor, action.pause.reason, action.pause.until, now, 'system', {
      consecutiveErrors: action.consecutiveErrors,
      rateLimitStrikes: action.rateLimitStrikes,
    })
  } else {
    await tx
      .update(agentSettings)
      .set({
        consecutiveErrors: action.consecutiveErrors,
        rateLimitStrikes: action.rateLimitStrikes,
        updatedAt: now,
      })
      .where(eq(agentSettings.transport, TRANSPORT))
  }
  const open = c.status === 'active' || c.status === 'needs_human'
  if (action.message === 'wrong_number' && c.inquiryStatus === 'draft') {
    await markAgentInquiryUnreachable(
      tx,
      actor,
      c.inquiryId,
      sent,
      messengerId,
      now,
      inquiryOpts(opts),
    )
    if (open) await saveState(tx, c, { ...stateOf(c), status: 'wrong_number' }, now)
  } else if (action.message !== 'retry' && open) {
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
      payload: { reason: 'send_failed', class: cls },
      occurredAt: now,
    })
  }
  return false
}
