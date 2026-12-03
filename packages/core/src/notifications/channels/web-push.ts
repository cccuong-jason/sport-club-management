import type { ChannelResult, FetchLike, NotificationChannel, OutboundNotification } from './types'
import { classifyHttpStatus, networkFailure, retryAfterMs } from './types'

export type WebPushConfig = {
  /** VAPID keys (base64url) and contact (mailto: or https: URL). */
  publicKey?: string
  privateKey?: string
  subject?: string
  fetch?: FetchLike
}

/** What the service worker receives: a key and params to render in the reader's locale. */
export type WebPushPayload = {
  v: 1
  notificationId: string
  clubId: string
  category: string
  messageKey: string
  params: Record<string, string | number>
  link: string | null
}

const DAY_S = 24 * 3600

/** Push TTL: until the message stops being useful, at most a day, at least a minute. */
export function pushTtlSeconds(expiresAt: Date | null, now: Date): number {
  if (!expiresAt) return DAY_S
  return Math.max(60, Math.min(DAY_S, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)))
}

/**
 * Web push (RFC 8030/8291/8292) with VAPID. Encryption and VAPID headers come
 * from the `web-push` library; the request goes through `fetch` so tests can
 * replay fixtures. A user may have several browsers: success on any one is a
 * success, 404/410 subscriptions are reported as gone (the worker deletes them).
 */
export function webPushChannel(cfg: WebPushConfig): NotificationChannel {
  const configured = Boolean(cfg.publicKey && cfg.privateKey && cfg.subject)
  const doFetch: FetchLike = cfg.fetch ?? ((url, init) => fetch(url, init as RequestInit))
  return {
    kind: 'web_push',
    configured,
    async send(msg: OutboundNotification): Promise<ChannelResult> {
      if (!configured) return { ok: false, code: 'channel_not_configured' }
      if (msg.recipient.push.length === 0) return { ok: false, code: 'no_address' }
      const { generateRequestDetails } = await import('web-push')
      const payload: WebPushPayload = {
        v: 1,
        notificationId: msg.notificationId,
        clubId: msg.clubId,
        category: msg.category,
        messageKey: msg.messageKey,
        params: msg.params,
        link: msg.link,
      }
      const gone: string[] = []
      const delivered: string[] = []
      const failures: ChannelResult[] = []
      for (const target of msg.recipient.push) {
        let details: ReturnType<typeof generateRequestDetails>
        try {
          details = generateRequestDetails(
            { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
            JSON.stringify(payload),
            {
              vapidDetails: {
                subject: cfg.subject!,
                publicKey: cfg.publicKey!,
                privateKey: cfg.privateKey!,
              },
              TTL: pushTtlSeconds(msg.expiresAt, new Date()),
              urgency: msg.timeCritical ? 'high' : 'normal',
            },
          )
        } catch (e) {
          // Bad VAPID keys are our configuration; bad subscription keys are the subscription's.
          const message = e instanceof Error ? e.message : ''
          if (
            /vapid|subject|private key|public key/i.test(message) &&
            !/p256dh|auth/i.test(message)
          ) {
            return { ok: false, code: 'channel_not_configured' }
          }
          gone.push(target.id)
          continue
        }
        try {
          const res = await doFetch(details.endpoint, {
            method: details.method,
            headers: details.headers as Record<string, string>,
            body: details.body ? new Uint8Array(details.body) : undefined,
          })
          if (res.status === 404 || res.status === 410) {
            gone.push(target.id)
            continue
          }
          const r = classifyHttpStatus(res.status, retryAfterMs(res.headers.get('retry-after')))
          if (r.ok) delivered.push(target.id)
          else failures.push(r)
        } catch (e) {
          failures.push(networkFailure(e))
        }
      }
      const extra = { goneSubscriptionIds: gone, deliveredSubscriptionIds: delivered }
      if (delivered.length > 0) return { ok: true, providerMessageId: null, ...extra }
      // Prefer a failure worth retrying over a permanent one; with none left, the address is gone.
      const retryable = failures.find(
        (f) => !f.ok && f.code !== 'rejected' && f.code !== 'invalid_address',
      )
      if (retryable && !retryable.ok) return { ...retryable, ...extra }
      if (failures[0] && !failures[0].ok) return { ...failures[0], ...extra }
      return { ok: false, code: 'subscription_gone', ...extra }
    },
  }
}
