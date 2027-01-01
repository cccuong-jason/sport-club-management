import type { DeliveryErrorCode, ExternalChannelKind } from '@scm/contract'

/** How a channel retries. attempt 1 is the first send. */
export type RetryPolicy = {
  /** Delay after the first failure. */
  baseMs: number
  /** No delay is longer than this. */
  capMs: number
  /** After this many attempts a retryable failure becomes `retries_exhausted`. */
  maxAttempts: number
}

const MINUTE = 60_000

export const DEFAULT_RETRY_POLICIES: Record<ExternalChannelKind, RetryPolicy> = {
  web_push: { baseMs: 30_000, capMs: 30 * MINUTE, maxAttempts: 5 },
  mobile_push: { baseMs: 30_000, capMs: 30 * MINUTE, maxAttempts: 5 },
  // Critical messages: retry soon, give up early (they expire, and each try may cost).
  sms: { baseMs: 30_000, capMs: 10 * MINUTE, maxAttempts: 4 },
  email: { baseMs: MINUTE, capMs: 60 * MINUTE, maxAttempts: 6 },
}

/**
 * Failures that will not get better by trying again. Everything else (rate
 * limits, provider outages, timeouts, network errors, unknown) is retried.
 */
const PERMANENT: ReadonlySet<DeliveryErrorCode> = new Set<DeliveryErrorCode>([
  'channel_not_configured',
  'template_not_configured',
  'no_address',
  'invalid_address',
  'subscription_gone',
  'rejected',
  'retries_exhausted',
  'expired',
  'payload_too_large',
  'acknowledged',
  'primary_delivered',
  'recipient_absent',
  'sms_user_cap',
  'sms_budget_exhausted',
])

export function isPermanentFailure(code: DeliveryErrorCode): boolean {
  return PERMANENT.has(code)
}

/**
 * Exponential backoff with "equal jitter": the delay after failed attempt n is
 * in [d/2, d] where d = min(cap, base * 2^(n-1)). `jitter` is in [0, 1).
 */
export function retryDelayMs(attempt: number, policy: RetryPolicy, jitter: number): number {
  if (!Number.isInteger(attempt) || attempt < 1) throw new RangeError('attempt must be >= 1')
  const j = Math.min(Math.max(jitter, 0), 0.999999)
  const exp = Math.min(policy.capMs, policy.baseMs * 2 ** Math.min(attempt - 1, 40))
  return Math.round(exp / 2 + (exp / 2) * j)
}

/** Deterministic jitter in [0, 1) from a delivery id and attempt (FNV-1a). */
export function jitterFor(id: string, attempt: number): number {
  let h = 0x811c9dc5
  const s = `${id}:${attempt}`
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h / 0x1_0000_0000
}

/** What a channel reports for one attempt. */
export type SendOutcome =
  | { ok: true; providerMessageId?: string | null }
  | { ok: false; code: DeliveryErrorCode; retryAfterMs?: number | null }

/** The delivery's next state after an attempt. */
export type DeliveryStep =
  | { status: 'sent' }
  | { status: 'pending'; nextAttemptAt: Date; errorCode: DeliveryErrorCode }
  | { status: 'failed'; errorCode: DeliveryErrorCode }

export function nextDeliveryStep(input: {
  outcome: SendOutcome
  /** The attempt that just ran (1-based). */
  attempt: number
  policy: RetryPolicy
  now: Date
  jitter: number
  /** A message that is useless after this instant is not retried past it. */
  expiresAt?: Date | null
}): DeliveryStep {
  const { outcome, attempt, policy, now } = input
  if (outcome.ok) return { status: 'sent' }
  if (isPermanentFailure(outcome.code)) return { status: 'failed', errorCode: outcome.code }
  if (attempt >= policy.maxAttempts) return { status: 'failed', errorCode: 'retries_exhausted' }
  const backoff = retryDelayMs(attempt, policy, input.jitter)
  const hinted = Math.max(0, Math.min(outcome.retryAfterMs ?? 0, policy.capMs))
  const next = new Date(now.getTime() + Math.max(backoff, hinted))
  if (input.expiresAt && next.getTime() >= input.expiresAt.getTime()) {
    return { status: 'failed', errorCode: 'expired' }
  }
  return { status: 'pending', nextAttemptAt: next, errorCode: outcome.code }
}
