import type { ChannelResult, FetchLike, NotificationChannel, OutboundNotification } from './types'
import { classifyHttpStatus, networkFailure, retryAfterMs } from './types'

export const ZNS_TEMPLATE_ENDPOINT = 'https://business.openapi.zalo.me/message/template'

export type ZaloZnsChannelConfig = {
  /** OA access token. Rotation (refresh token flow) is the caller's job: pass a getter. */
  accessToken?: string | (() => Promise<string | null>)
  /** Approved ZNS template id per message key; a key without one is not sent on Zalo. */
  templates?: Record<string, string>
  fetch?: FetchLike
  endpoint?: string
}

/** Vietnamese mobile number in the international form ZNS expects (84xxxxxxxxx), or null. */
export function normalizeVnPhone(raw: string | null): string | null {
  if (!raw) return null
  const digits = raw.replace(/[\s.()-]/g, '')
  let national: string
  if (/^\+84\d{9}$/.test(digits)) national = digits.slice(3)
  else if (/^84\d{9}$/.test(digits)) national = digits.slice(2)
  else if (/^0\d{9}$/.test(digits)) national = digits.slice(1)
  else return null
  // Mobile prefixes start with 3, 5, 7, 8 or 9.
  return /^[35789]\d{8}$/.test(national) ? `84${national}` : null
}

/**
 * ZNS error codes we act on. Everything else that is not 0 is treated as a
 * permanent rejection (never retried blindly). Check against the current Zalo
 * docs before going live; unknown codes are recorded as `rejected`.
 */
const ZNS_ERRORS: Record<number, ChannelResult> = {
  [-124]: { ok: false, code: 'channel_not_configured' }, // access token invalid or expired
  [-108]: { ok: false, code: 'invalid_address' }, // phone number invalid
  [-118]: { ok: false, code: 'invalid_address' }, // no Zalo account for the phone
  [-1]: { ok: false, code: 'provider_unavailable' }, // internal error at Zalo
}

/** Template values are strings in ZNS. */
function templateData(params: Record<string, string | number>): Record<string, string> {
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))
}

/**
 * Zalo Notification Service: approved template messages to a phone number.
 * Templates are keyed by our message key, so the content stays a key + params
 * end to end; Zalo renders the approved Vietnamese template.
 */
export function zaloZnsChannel(cfg: ZaloZnsChannelConfig): NotificationChannel {
  const configured = Boolean(cfg.accessToken)
  const doFetch: FetchLike = cfg.fetch ?? ((url, init) => fetch(url, init as RequestInit))
  return {
    kind: 'zalo',
    configured,
    async send(msg: OutboundNotification): Promise<ChannelResult> {
      if (!configured) return { ok: false, code: 'channel_not_configured' }
      const token =
        typeof cfg.accessToken === 'function' ? await cfg.accessToken() : (cfg.accessToken ?? null)
      if (!token) return { ok: false, code: 'channel_not_configured' }
      const templateId = cfg.templates?.[msg.messageKey]
      if (!templateId) return { ok: false, code: 'template_not_configured' }
      const phone = normalizeVnPhone(msg.recipient.phone)
      if (!phone) return { ok: false, code: msg.recipient.phone ? 'invalid_address' : 'no_address' }
      try {
        const res = await doFetch(cfg.endpoint ?? ZNS_TEMPLATE_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/json', access_token: token },
          body: JSON.stringify({
            phone,
            template_id: templateId,
            template_data: templateData(msg.params),
            // Zalo dedupes on tracking_id: a resend after a crash is not a second message.
            tracking_id: msg.deliveryId,
          }),
        })
        if (res.status !== 200) {
          return classifyHttpStatus(res.status, retryAfterMs(res.headers.get('retry-after')))
        }
        let body: { error?: unknown; data?: { msg_id?: unknown } }
        try {
          body = JSON.parse(await res.text()) as typeof body
        } catch {
          return { ok: false, code: 'unknown' }
        }
        const error = typeof body.error === 'number' ? body.error : Number.NaN
        if (error === 0) {
          const id = body.data?.msg_id
          return { ok: true, providerMessageId: typeof id === 'string' ? id : null }
        }
        return (
          ZNS_ERRORS[error] ?? { ok: false, code: Number.isNaN(error) ? 'unknown' : 'rejected' }
        )
      } catch (e) {
        return networkFailure(e)
      }
    },
  }
}
