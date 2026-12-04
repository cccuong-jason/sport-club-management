import type { AgentMessagePurpose, AgentPauseReason, AgentSendBlock } from '@scm/contract'
import type { SendFailure } from '../../venue-verification/domain/inquiry-state'
import {
  AGENT_DAY_MS,
  AGENT_HOUR_MS,
  AGENT_VN_OFFSET_MS,
  DEFAULT_INQUIRY_AGENT_CONFIG,
  AGENT_MINUTE_MS,
  type AgentCaps,
  type InquiryAgentConfig,
} from './config'

/*
 * Account safety (ADR 0032): when a message may go out, and what an error means for the
 * whole transport. Pure: the repository gathers counts under the settings row lock and
 * asks evaluateAgentSend(); randomness comes from a seed (the outbox id), so a message's
 * delays are random across messages but reproducible in tests.
 */

// ---------------------------------------------------------------------------
// Local time (Asia/Ho_Chi_Minh)

/** Minutes after local midnight (0..1439). */
export function agentLocalMinutes(at: Date): number {
  const local = at.getTime() + AGENT_VN_OFFSET_MS
  return Math.floor((((local % AGENT_DAY_MS) + AGENT_DAY_MS) % AGENT_DAY_MS) / AGENT_MINUTE_MS)
}

/** The UTC instant of local midnight on the local day of `at`. */
export function agentLocalDayStart(at: Date): Date {
  const local = at.getTime() + AGENT_VN_OFFSET_MS
  const midnight = local - (((local % AGENT_DAY_MS) + AGENT_DAY_MS) % AGENT_DAY_MS)
  return new Date(midnight - AGENT_VN_OFFSET_MS)
}

export function isWithinAgentSendWindow(
  at: Date,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): boolean {
  const m = agentLocalMinutes(at)
  return m >= cfg.sendWindow.startMinute && m < cfg.sendWindow.endMinute
}

/** The next instant (>= at) inside the send window. */
export function nextAgentSendWindowStart(
  at: Date,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): Date {
  if (isWithinAgentSendWindow(at, cfg)) return at
  const start = agentLocalDayStart(at).getTime() + cfg.sendWindow.startMinute * AGENT_MINUTE_MS
  return new Date(start > at.getTime() ? start : start + AGENT_DAY_MS)
}

// ---------------------------------------------------------------------------
// Jitter

/** FNV-1a (32 bit) of a string. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** A number in [0, 1) derived from a seed and a purpose (independent per purpose). */
export function agentUnit(seed: string, purpose: string): number {
  return fnv1a(`${purpose}:${seed}`) / 2 ** 32
}

/** Reaction time before a reply goes out (uniform in [replyMin, replyMax]). */
export function agentReplyDelayMs(
  seed: string,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): number {
  const { replyMinSec, replyMaxSec } = cfg.delays
  return Math.round((replyMinSec + agentUnit(seed, 'reply') * (replyMaxSec - replyMinSec)) * 1000)
}

/** How far after approval a new opener goes out (spread so openers never come in a burst). */
export function agentOpenerDelayMs(
  seed: string,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): number {
  return Math.round(agentUnit(seed, 'opener') * cfg.delays.openerSpreadMin * AGENT_MINUTE_MS)
}

/** Typing time for a text: its length at a human pace, plus or minus jitter, clamped. */
export function agentTypingMs(
  text: string,
  seed: string,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): number {
  const { charsPerSecond, minMs, maxMs, jitter } = cfg.typing
  const base = ([...text].length / charsPerSecond) * 1000
  const factor = 1 + jitter * (2 * agentUnit(seed, 'typing') - 1)
  return Math.round(Math.min(maxMs, Math.max(minMs, base * factor)))
}

/** A minimum gap grown by up to `gapJitter`, per message. */
export function agentGapMs(
  baseMs: number,
  seed: string,
  purpose: string,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): number {
  return Math.round(baseMs * (1 + cfg.delays.gapJitter * agentUnit(seed, purpose)))
}

// ---------------------------------------------------------------------------
// Caps (warm-up)

export type EffectiveCaps = AgentCaps & {
  /** 0-based day of the warm-up, or null once the warm-up is over. */
  warmupDay: number | null
}

/**
 * The caps in force: the warm-up step for the account's age, or the full caps after the
 * warm-up. An account that never sent (no start date) is on warm-up day 0.
 */
export function effectiveAgentCaps(
  accountStartedAt: Date | null,
  now: Date,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): EffectiveCaps {
  const day = accountStartedAt
    ? Math.max(0, Math.floor((now.getTime() - accountStartedAt.getTime()) / AGENT_DAY_MS))
    : 0
  if (day >= cfg.warmup.days || cfg.warmup.steps.length === 0) {
    return { ...cfg.caps, warmupDay: null }
  }
  let step = cfg.warmup.steps[0]!
  for (const s of cfg.warmup.steps) if (s.fromDay <= day) step = s
  return {
    newContactsPerDay: Math.min(step.newContactsPerDay, cfg.caps.newContactsPerDay),
    newContactsPerHour: Math.min(step.newContactsPerHour, cfg.caps.newContactsPerHour),
    messagesPerHour: Math.min(step.messagesPerHour, cfg.caps.messagesPerHour),
    warmupDay: day,
  }
}

// ---------------------------------------------------------------------------
// The gate

export type AgentGateInput = {
  now: Date
  /** INQUIRY_AGENT_KILL_SWITCH: nothing goes out, whatever the database says. */
  killSwitch: boolean
  settings: {
    paused: boolean
    /** An automatic pause ends here; null while paused = until the owner resumes. */
    pausedUntil: Date | null
    accountStartedAt: Date | null
    lastSentAt: Date | null
  }
  message: {
    /** Seed for the per-message jitter (the outbox id). */
    id: string
    purpose: AgentMessagePurpose
    notBefore: Date
    /** The venue's contact was never messaged before (a new contact). */
    newContact: boolean
    /** The venue (or its contact) asked not to be contacted. */
    optedOut: boolean
    /** Outbound messages to this venue since its last message. */
    unanswered: number
  }
  usage: {
    newContactsToday: number
    newContactsLastHour: number
    messagesLastHour: number
    lastNewContactAt: Date | null
  }
}

export type AgentGateDecision =
  | { allowed: true; caps: EffectiveCaps }
  | {
      allowed: false
      reason: AgentSendBlock
      /** When to look again; null = not until something changes (resume, a venue reply). */
      retryAt: Date | null
      caps: EffectiveCaps
    }

/** True while a pause is in force at `now`. */
export function isAgentPaused(
  s: { paused: boolean; pausedUntil: Date | null },
  now: Date,
): boolean {
  return s.paused && (s.pausedUntil === null || s.pausedUntil.getTime() > now.getTime())
}

/**
 * May this message go out now? Checks, in order: kill switch, pause, opt-out, the message's
 * own earliest time, the local send window, unanswered messages, the hourly message cap, the
 * new-contact caps and gap, and the gap between any two sends. The opt-out acknowledgement
 * is the one message allowed to an opted-out venue.
 */
export function evaluateAgentSend(
  input: AgentGateInput,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): AgentGateDecision {
  const { now, settings, message: m, usage } = input
  const caps = effectiveAgentCaps(settings.accountStartedAt, now, cfg)
  const t = now.getTime()
  const block = (reason: AgentSendBlock, retryAt: Date | null): AgentGateDecision => ({
    allowed: false,
    reason,
    retryAt,
    caps,
  })
  const later = (ms: number) => new Date(t + ms)

  if (input.killSwitch) return block('kill_switch', null)
  if (isAgentPaused(settings, now)) return block('paused', settings.pausedUntil)
  if (m.optedOut && m.purpose !== 'opt_out_ack') return block('do_not_contact', null)
  if (m.notBefore.getTime() > t) return block('not_before', m.notBefore)
  if (!isWithinAgentSendWindow(now, cfg)) {
    return block('outside_send_window', nextAgentSendWindowStart(now, cfg))
  }
  const isReply = m.purpose === 'opt_out_ack' || m.purpose === 'wrong_number_ack'
  if (!isReply && m.unanswered >= cfg.maxUnansweredPerVenue) {
    return block('unanswered_limit', null)
  }
  const capRetry = cfg.delays.capRetryMin * AGENT_MINUTE_MS
  if (usage.messagesLastHour >= caps.messagesPerHour) {
    return block('messages_per_hour', later(capRetry))
  }
  if (m.newContact) {
    if (usage.newContactsToday >= caps.newContactsPerDay) {
      const tomorrow = new Date(agentLocalDayStart(now).getTime() + AGENT_DAY_MS)
      return block('new_contacts_per_day', nextAgentSendWindowStart(tomorrow, cfg))
    }
    if (usage.newContactsLastHour >= caps.newContactsPerHour) {
      return block('new_contacts_per_hour', later(capRetry))
    }
    if (usage.lastNewContactAt) {
      const gap = agentGapMs(
        cfg.delays.minGapNewContactsMin * AGENT_MINUTE_MS,
        m.id,
        'contact-gap',
        cfg,
      )
      const at = usage.lastNewContactAt.getTime() + gap
      if (at > t) return block('min_gap', new Date(at))
    }
  }
  if (settings.lastSentAt) {
    const gap = agentGapMs(cfg.delays.minGapBetweenSendsSec * 1000, m.id, 'send-gap', cfg)
    const at = settings.lastSentAt.getTime() + gap
    if (at > t) return block('min_gap', new Date(at))
  }
  return { allowed: true, caps }
}

// ---------------------------------------------------------------------------
// Errors -> transport state

/** What a failed send means. */
export type AgentFailureClass =
  'not_on_channel' | 'invalid_recipient' | 'blocked' | 'rate_limited' | 'auth_expired' | 'transient'

/** Provider codes the personal Zalo messenger reports (see zaloPersonalMessenger). */
export const AGENT_PROVIDER_CODES = ['blocked', 'rate_limited', 'auth_expired'] as const

/** Maps a messenger SendResult failure to a class. Unknown codes are transient. */
export function classifyAgentSendFailure(failure: {
  reason: SendFailure
  providerCode?: string | undefined
}): AgentFailureClass {
  if (failure.reason === 'not_on_channel') return 'not_on_channel'
  if (failure.reason === 'invalid_recipient') return 'invalid_recipient'
  const code = failure.providerCode
  if (code === 'blocked' || code === 'rate_limited' || code === 'auth_expired') return code
  return 'transient'
}

export type AgentFailureAction = {
  /** Pause the whole transport, or not. */
  pause: { reason: AgentPauseReason; until: Date | null } | null
  consecutiveErrors: number
  rateLimitStrikes: number
  /**
   * retry: the message stays queued (attempts + 1); failed: give up and hand off;
   * wrong_number: the contact is not reachable on this transport.
   */
  message: 'retry' | 'failed' | 'wrong_number'
}

/**
 * What to do after a failed send. Blocks and lost sessions pause until the owner resumes;
 * rate limits back off exponentially; transient errors pause after a run of them. A message
 * that keeps failing is given up after `maxSendAttempts` (it is never sent twice).
 */
export function agentFailureAction(
  cls: AgentFailureClass,
  state: { consecutiveErrors: number; rateLimitStrikes: number; attempts: number },
  now: Date,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): AgentFailureAction {
  const b = cfg.backoff
  const attempts = state.attempts + 1
  const retryOrFail = attempts >= b.maxSendAttempts ? ('failed' as const) : ('retry' as const)
  switch (cls) {
    case 'not_on_channel':
    case 'invalid_recipient':
      // The provider answered properly: the session works.
      return {
        pause: null,
        consecutiveErrors: 0,
        rateLimitStrikes: state.rateLimitStrikes,
        message: 'wrong_number',
      }
    case 'blocked':
    case 'auth_expired':
      return {
        pause: { reason: cls, until: null },
        consecutiveErrors: state.consecutiveErrors + 1,
        rateLimitStrikes: state.rateLimitStrikes,
        message: retryOrFail,
      }
    case 'rate_limited': {
      const minutes = Math.min(
        b.rateLimitedMaxHours * 60,
        b.rateLimitedBaseMin * 2 ** state.rateLimitStrikes,
      )
      return {
        pause: {
          reason: 'rate_limited',
          until: new Date(now.getTime() + minutes * AGENT_MINUTE_MS),
        },
        consecutiveErrors: state.consecutiveErrors + 1,
        rateLimitStrikes: state.rateLimitStrikes + 1,
        message: retryOrFail,
      }
    }
    case 'transient': {
      const errors = state.consecutiveErrors + 1
      const over = errors - b.transientErrorsBeforePause
      const pause =
        over >= 0
          ? {
              reason: 'error_backoff' as const,
              until: new Date(
                now.getTime() +
                  Math.min(b.transientPauseMaxMin, b.transientPauseMin * 2 ** over) *
                    AGENT_MINUTE_MS,
              ),
            }
          : null
      return {
        pause,
        consecutiveErrors: errors,
        rateLimitStrikes: state.rateLimitStrikes,
        message: retryOrFail,
      }
    }
  }
}

/** A conversation went quiet: when it is considered stale. */
export function agentStaleAt(
  lastOutboundAt: Date,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): Date {
  return new Date(lastOutboundAt.getTime() + cfg.conversation.staleReplyHours * AGENT_HOUR_MS)
}
