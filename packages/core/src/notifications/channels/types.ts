import type {
  ExternalChannelKind,
  NotificationCategory,
  NotificationCriticality,
  SmsProviderId,
} from '@scm/contract'
import type { SendOutcome } from '../domain/backoff'
import type { NotificationParams } from '../domain/types'
import type { DeviceTarget } from './mobile-push'

export type PushTarget = { id: string; endpoint: string; p256dh: string; auth: string }

/** Everything a channel needs to send one message. Content is a key + params, never text. */
export type OutboundNotification = {
  deliveryId: string
  attempt: number
  channel: ExternalChannelKind
  /** Null for a person's own notification (games, ADR 0053). */
  clubId: string | null
  notificationId: string
  category: NotificationCategory
  /** Key under Notifications.messages; `digest` for a summary. */
  messageKey: string
  params: NotificationParams
  link: string | null
  /** From the message key's channel policy (ADR 0030): push urgency and TTL follow it. */
  criticality: NotificationCriticality
  timeCritical: boolean
  /** Providers may drop the message after this instant. */
  expiresAt: Date | null
  recipient: {
    userId: string
    email: string | null
    phone: string | null
    push: PushTarget[]
    devices: DeviceTarget[]
  }
}

/**
 * A channel's report: the outcome plus what it learned about the addresses it used (web push
 * subscriptions, or devices for `mobile_push`).
 */
export type ChannelResult = SendOutcome & {
  /** Addresses the push service says are gone: the worker deletes them. */
  goneSubscriptionIds?: string[]
  /** Addresses that accepted the message. */
  deliveredSubscriptionIds?: string[]
  /** An SMS the provider accepted: recorded in sms_messages with the delivery. */
  sms?: {
    id: string
    provider: SmsProviderId
    providerMessageId: string | null
    segments: number
    to: string
  }
}

/**
 * One transport (web push, mobile push, SMS, email). `send` never throws for provider
 * problems: it classifies them into a DeliveryErrorCode. A real adapter
 * without its keys answers `channel_not_configured` (permanent).
 */
export interface NotificationChannel {
  readonly kind: ExternalChannelKind
  readonly configured: boolean
  send(message: OutboundNotification): Promise<ChannelResult>
}

export type ChannelRegistry = Record<ExternalChannelKind, NotificationChannel>

/** Minimal fetch, injectable for fixture-based tests. */
export type FetchLike = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string | Uint8Array
    signal?: AbortSignal
  },
) => Promise<{
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
}>

/** Retry-After (seconds or HTTP date) in ms, or null. */
export function retryAfterMs(value: string | null, now: Date = new Date()): number | null {
  if (!value) return null
  const s = Number(value)
  if (Number.isFinite(s) && s >= 0) return Math.round(s * 1000)
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : Math.max(0, at - now.getTime())
}

/** Classifies a thrown fetch error. */
export function networkFailure(e: unknown): ChannelResult {
  const name = e instanceof Error ? e.name : ''
  return {
    ok: false,
    code: name === 'AbortError' || name === 'TimeoutError' ? 'timeout' : 'network_error',
  }
}

/** Generic HTTP status classification shared by the adapters. */
export function classifyHttpStatus(status: number, retryAfter: number | null): ChannelResult {
  if (status >= 200 && status < 300) return { ok: true }
  if (status === 429) return { ok: false, code: 'rate_limited', retryAfterMs: retryAfter }
  if (status === 408) return { ok: false, code: 'timeout' }
  if (status >= 500) return { ok: false, code: 'provider_unavailable', retryAfterMs: retryAfter }
  if (status === 401 || status === 403) return { ok: false, code: 'channel_not_configured' }
  if (status === 404 || status === 410) return { ok: false, code: 'invalid_address' }
  return { ok: false, code: 'rejected' }
}
