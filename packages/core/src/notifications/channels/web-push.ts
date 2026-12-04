import type { WebPushPayload } from '@scm/contract'
import { pushTtlSeconds, pushUrgency } from '../domain/channel-policy'
import type {
  ChannelResult,
  FetchLike,
  NotificationChannel,
  OutboundNotification,
  PushTarget,
} from './types'
import { classifyHttpStatus, networkFailure, retryAfterMs } from './types'

export type WebPushConfig = {
  /** VAPID keys (base64url) and contact (mailto: or https: URL). */
  publicKey?: string
  privateKey?: string
  subject?: string
  fetch?: FetchLike
  now?: () => Date
}

export type { WebPushPayload }

/**
 * Largest plaintext payload we send. One aes128gcm record is 4096 bytes: 86 bytes of
 * header, a 16-byte tag and a padding delimiter leave 3993; FCM caps the whole message at
 * 4096 bytes. We keep a margin.
 */
export const MAX_PUSH_PAYLOAD_BYTES = 3_800

const utf8Length = (s: string) => new TextEncoder().encode(s).length

/**
 * The payload for one notification: the full one (key + params) when it fits, otherwise a
 * minimal one without params (the service worker then reads the inbox), otherwise null.
 */
export function buildPushPayload(
  msg: Pick<
    OutboundNotification,
    'notificationId' | 'category' | 'messageKey' | 'params' | 'link'
  > & {
    clubId: string | null
    receipt: boolean
  },
  limit: number = MAX_PUSH_PAYLOAD_BYTES,
): { json: string; minimal: boolean } | null {
  const base: WebPushPayload = {
    v: 1,
    notificationId: msg.notificationId,
    clubId: msg.clubId,
    category: msg.category,
    messageKey: msg.messageKey,
    params: msg.params,
    link: msg.link,
    tag: msg.notificationId,
    minimal: false,
    receipt: msg.receipt,
  }
  const full = JSON.stringify(base)
  if (utf8Length(full) <= limit) return { json: full, minimal: false }
  const minimal = JSON.stringify({ ...base, params: {}, link: null, minimal: true })
  return utf8Length(minimal) <= limit ? { json: minimal, minimal: true } : null
}

/**
 * RFC 8030 Topic (at most 32 base64url characters): a push service replaces a queued
 * message with the same topic, so a resend of one notification (retry, lease recovery)
 * reaches an offline device once. The notification id without dashes is 32 hex characters.
 */
export function pushTopic(notificationId: string): string {
  return notificationId.replace(/[^A-Za-z0-9]/g, '').slice(0, 32)
}

export type PushSendOptions = {
  ttlSeconds: number
  urgency: 'very-low' | 'low' | 'normal' | 'high'
  topic?: string
}

export type PushFanout = {
  delivered: string[]
  gone: string[]
  failures: ChannelResult[]
  /** Our VAPID configuration was refused by the library. */
  misconfigured: boolean
}

/**
 * Sends one payload to each target. 404/410 marks a subscription gone (the caller deletes
 * it); an invalid subscription key is gone too. Never throws.
 */
export async function pushToTargets(
  cfg: WebPushConfig,
  targets: readonly PushTarget[],
  payload: string,
  options: PushSendOptions,
): Promise<PushFanout> {
  const doFetch: FetchLike = cfg.fetch ?? ((url, init) => fetch(url, init as RequestInit))
  const { generateRequestDetails } = await import('web-push')
  const out: PushFanout = { delivered: [], gone: [], failures: [], misconfigured: false }
  for (const target of targets) {
    let details: ReturnType<typeof generateRequestDetails>
    try {
      details = generateRequestDetails(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        payload,
        {
          vapidDetails: {
            subject: cfg.subject!,
            publicKey: cfg.publicKey!,
            privateKey: cfg.privateKey!,
          },
          TTL: options.ttlSeconds,
          urgency: options.urgency,
          ...(options.topic ? { topic: options.topic } : {}),
        },
      )
    } catch (e) {
      // Bad VAPID keys are our configuration; bad subscription keys are the subscription's.
      const message = e instanceof Error ? e.message : ''
      if (/vapid|subject|private key|public key/i.test(message) && !/p256dh|auth/i.test(message)) {
        out.misconfigured = true
        return out
      }
      out.gone.push(target.id)
      continue
    }
    try {
      const res = await doFetch(details.endpoint, {
        method: details.method,
        headers: details.headers as Record<string, string>,
        body: details.body ? new Uint8Array(details.body) : undefined,
      })
      if (res.status === 404 || res.status === 410) {
        out.gone.push(target.id)
        continue
      }
      if (res.status === 413) {
        out.failures.push({ ok: false, code: 'payload_too_large' })
        continue
      }
      const r = classifyHttpStatus(res.status, retryAfterMs(res.headers.get('retry-after')))
      if (r.ok) out.delivered.push(target.id)
      else out.failures.push(r)
    } catch (e) {
      out.failures.push(networkFailure(e))
    }
  }
  return out
}

/** One result for a fan-out: any device reached is a success. */
export function fanoutResult(f: PushFanout): ChannelResult {
  const extra = { goneSubscriptionIds: f.gone, deliveredSubscriptionIds: f.delivered }
  if (f.misconfigured) return { ok: false, code: 'channel_not_configured', ...extra }
  if (f.delivered.length > 0) return { ok: true, providerMessageId: null, ...extra }
  // Prefer a failure worth retrying over a permanent one; with none left, the address is gone.
  const retryable = f.failures.find(
    (x) =>
      !x.ok &&
      x.code !== 'rejected' &&
      x.code !== 'invalid_address' &&
      x.code !== 'payload_too_large',
  )
  if (retryable && !retryable.ok) return { ...retryable, ...extra }
  if (f.failures[0] && !f.failures[0].ok) return { ...f.failures[0], ...extra }
  return { ok: false, code: 'subscription_gone', ...extra }
}

export function isWebPushConfigured(cfg: WebPushConfig): boolean {
  return Boolean(cfg.publicKey && cfg.privateKey && cfg.subject)
}

/**
 * Web push (RFC 8030/8291/8292) with VAPID (ADR 0029, hardened in ADR 0030). Encryption and
 * VAPID headers come from the `web-push` library; the request goes through `fetch` so tests
 * replay fixtures. A user may have several browsers: success on any one is a success, gone
 * subscriptions (404/410) are reported for deletion. Urgency and TTL follow the message's
 * criticality, a Topic collapses resends of one notification, and a payload over the size
 * limit is sent minimal (no params) or not at all (`payload_too_large`).
 */
export function webPushChannel(cfg: WebPushConfig): NotificationChannel {
  const configured = isWebPushConfigured(cfg)
  const clock = cfg.now ?? (() => new Date())
  return {
    kind: 'web_push',
    configured,
    async send(msg: OutboundNotification): Promise<ChannelResult> {
      if (!configured) return { ok: false, code: 'channel_not_configured' }
      if (msg.recipient.push.length === 0) return { ok: false, code: 'no_address' }
      const payload = buildPushPayload({ ...msg, receipt: msg.criticality === 'critical' })
      if (!payload) return { ok: false, code: 'payload_too_large' }
      const fanout = await pushToTargets(cfg, msg.recipient.push, payload.json, {
        ttlSeconds: pushTtlSeconds(msg.expiresAt, clock(), msg.criticality),
        urgency: pushUrgency(msg.criticality, msg.timeCritical),
        topic: pushTopic(msg.notificationId),
      })
      return fanoutResult(fanout)
    },
  }
}
