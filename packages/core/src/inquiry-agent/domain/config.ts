/**
 * Tunable numbers of the inquiry agent (ADR 0032). Starting values chosen to look like one
 * person answering messages by hand; every function takes a config so tests and calibration
 * can pass their own. Times are UTC instants; local rules use Asia/Ho_Chi_Minh (UTC+7, no DST).
 */
export type AgentCaps = {
  newContactsPerDay: number
  newContactsPerHour: number
  messagesPerHour: number
}

export type WarmupStep = AgentCaps & {
  /** First day (0-based, counted from account_started_at) this step applies to. */
  fromDay: number
}

export type InquiryAgentConfig = {
  /** Local send window, minutes after local midnight: [start, end). */
  sendWindow: { startMinute: number; endMinute: number }
  caps: AgentCaps
  warmup: {
    /** Days the warm-up lasts; from this day on, `caps` apply. */
    days: number
    /** Ascending by fromDay; the first step starts at day 0. */
    steps: readonly WarmupStep[]
  }
  /** Outbound messages to a venue since its last message, at most. */
  maxUnansweredPerVenue: number
  delays: {
    /** Reaction time before replying to a venue message, uniform in [min, max]. */
    replyMinSec: number
    replyMaxSec: number
    /** New openers are spread over this many minutes after they are approved. */
    openerSpreadMin: number
    /** Any two sends are at least this far apart (plus jitter). */
    minGapBetweenSendsSec: number
    /** Two new contacts are at least this far apart (plus jitter). */
    minGapNewContactsMin: number
    /** Gaps grow by up to this share (0.5 = up to +50%), per message. */
    gapJitter: number
    /** How long a capped message waits before the gate looks again. */
    capRetryMin: number
  }
  typing: { charsPerSecond: number; minMs: number; maxMs: number; jitter: number }
  backoff: {
    /** First rate-limit pause; doubles per strike in a row, capped. */
    rateLimitedBaseMin: number
    rateLimitedMaxHours: number
    /** This many transient errors in a row pause the transport. */
    transientErrorsBeforePause: number
    transientPauseMin: number
    transientPauseMaxMin: number
    /** A message is tried at most this many times, then fails (owner). */
    maxSendAttempts: number
    /** A message stuck in `sending` this long is failed (never resent). */
    sendingStuckMin: number
  }
  conversation: {
    /** Questions per message, at most. */
    questionsPerTurn: number
    /** A slot asked this many times without an answer is dropped. */
    maxAskPerSlot: number
    /** Messages with questions per conversation, at most. */
    maxQuestionTurns: number
    /** A conversation the venue stopped answering ends after this many hours. */
    staleReplyHours: number
  }
  /** New conversations one start run creates at most. */
  startPerRun: number
  /** Messages one sender run sends at most. */
  sendPerRun: number
}

export const DEFAULT_INQUIRY_AGENT_CONFIG: InquiryAgentConfig = {
  sendWindow: { startMinute: 8 * 60, endMinute: 20 * 60 + 30 },
  caps: { newContactsPerDay: 15, newContactsPerHour: 4, messagesPerHour: 20 },
  warmup: {
    days: 14,
    steps: [
      { fromDay: 0, newContactsPerDay: 3, newContactsPerHour: 1, messagesPerHour: 8 },
      { fromDay: 3, newContactsPerDay: 6, newContactsPerHour: 2, messagesPerHour: 12 },
      { fromDay: 7, newContactsPerDay: 10, newContactsPerHour: 3, messagesPerHour: 16 },
    ],
  },
  maxUnansweredPerVenue: 2,
  delays: {
    replyMinSec: 30,
    replyMaxSec: 150,
    openerSpreadMin: 20,
    minGapBetweenSendsSec: 45,
    minGapNewContactsMin: 10,
    gapJitter: 0.5,
    capRetryMin: 5,
  },
  typing: { charsPerSecond: 6, minMs: 1_500, maxMs: 20_000, jitter: 0.25 },
  backoff: {
    rateLimitedBaseMin: 60,
    rateLimitedMaxHours: 24,
    transientErrorsBeforePause: 3,
    transientPauseMin: 15,
    transientPauseMaxMin: 240,
    maxSendAttempts: 5,
    sendingStuckMin: 10,
  },
  conversation: {
    questionsPerTurn: 2,
    maxAskPerSlot: 2,
    maxQuestionTurns: 4,
    staleReplyHours: 48,
  },
  startPerRun: 5,
  sendPerRun: 3,
}

export const AGENT_MINUTE_MS = 60_000
export const AGENT_HOUR_MS = 60 * AGENT_MINUTE_MS
export const AGENT_DAY_MS = 24 * AGENT_HOUR_MS
/** Asia/Ho_Chi_Minh is UTC+7 all year (no daylight saving time). */
export const AGENT_VN_OFFSET_MS = 7 * AGENT_HOUR_MS

/** Refuses configs that would let the agent send at night or without limits. */
export function assertAgentConfig(cfg: InquiryAgentConfig): InquiryAgentConfig {
  const problems: string[] = []
  const { startMinute, endMinute } = cfg.sendWindow
  if (!(startMinute >= 0 && endMinute <= 24 * 60 && startMinute < endMinute)) {
    problems.push('sendWindow')
  }
  const capsOk = (c: AgentCaps) =>
    [c.newContactsPerDay, c.newContactsPerHour, c.messagesPerHour].every(
      (n) => Number.isInteger(n) && n >= 0,
    ) && c.newContactsPerHour <= c.newContactsPerDay
  if (!capsOk(cfg.caps)) problems.push('caps')
  const steps = cfg.warmup.steps
  if (
    steps.length > 0 &&
    (steps[0]!.fromDay !== 0 ||
      steps.some((s, i) => !capsOk(s) || (i > 0 && s.fromDay <= steps[i - 1]!.fromDay)) ||
      steps.some((s) => s.fromDay >= cfg.warmup.days))
  ) {
    problems.push('warmup')
  }
  if (!(Number.isInteger(cfg.maxUnansweredPerVenue) && cfg.maxUnansweredPerVenue >= 1)) {
    problems.push('maxUnansweredPerVenue')
  }
  const d = cfg.delays
  if (!(d.replyMinSec >= 0 && d.replyMaxSec >= d.replyMinSec && d.gapJitter >= 0)) {
    problems.push('delays')
  }
  const ty = cfg.typing
  if (!(ty.charsPerSecond > 0 && ty.minMs >= 0 && ty.maxMs >= ty.minMs && ty.maxMs <= 60_000)) {
    problems.push('typing')
  }
  const c = cfg.conversation
  if (!(c.questionsPerTurn >= 1 && c.maxAskPerSlot >= 1 && c.maxQuestionTurns >= 1)) {
    problems.push('conversation')
  }
  if (problems.length > 0) {
    throw new Error(`Invalid inquiry agent config: ${problems.join(', ')}`)
  }
  return cfg
}
