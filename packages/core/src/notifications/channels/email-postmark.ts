import type { ChannelResult, FetchLike, NotificationChannel, OutboundNotification } from './types'
import { classifyHttpStatus, networkFailure, retryAfterMs } from './types'

export const POSTMARK_ENDPOINT = 'https://api.postmarkapp.com/email/withTemplate'

export type PostmarkConfig = {
  serverToken?: string
  from?: string
  messageStream?: string
  /** Template alias = prefix + message key (e.g. `scm-matchAccepted`). */
  templatePrefix?: string
  /** Locale passed to the template; Vietnamese first. */
  locale?: string
  fetch?: FetchLike
  endpoint?: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Email through Postmark templates: the template (one per message key, per
 * locale inside it) is rendered by the provider from the params, so no
 * sentence is built in code. Provider choice is the owner's; another
 * template-capable provider is an adapter swap.
 */
export function postmarkEmailChannel(cfg: PostmarkConfig): NotificationChannel {
  const configured = Boolean(cfg.serverToken && cfg.from)
  const doFetch: FetchLike = cfg.fetch ?? ((url, init) => fetch(url, init as RequestInit))
  return {
    kind: 'email',
    configured,
    async send(msg: OutboundNotification): Promise<ChannelResult> {
      if (!configured) return { ok: false, code: 'channel_not_configured' }
      const to = msg.recipient.email
      if (!to) return { ok: false, code: 'no_address' }
      if (!EMAIL.test(to)) return { ok: false, code: 'invalid_address' }
      try {
        const res = await doFetch(cfg.endpoint ?? POSTMARK_ENDPOINT, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'x-postmark-server-token': cfg.serverToken!,
          },
          body: JSON.stringify({
            From: cfg.from,
            To: to,
            TemplateAlias: `${cfg.templatePrefix ?? 'scm-'}${msg.messageKey}`,
            TemplateModel: { ...msg.params, locale: cfg.locale ?? 'vi', link: msg.link },
            MessageStream: cfg.messageStream ?? 'outbound',
            Tag: msg.category,
            Metadata: { deliveryId: msg.deliveryId },
          }),
        })
        const text = await res.text()
        let body: { ErrorCode?: unknown; MessageID?: unknown } = {}
        try {
          body = JSON.parse(text) as typeof body
        } catch {
          // Non-JSON bodies happen on gateway errors; the status decides.
        }
        if (res.status === 200 && body.ErrorCode === 0) {
          return {
            ok: true,
            providerMessageId: typeof body.MessageID === 'string' ? body.MessageID : null,
          }
        }
        if (res.status === 422) {
          switch (body.ErrorCode) {
            case 300: // invalid email request (bad address)
            case 406: // inactive recipient (bounced, unsubscribed, spam complaint)
              return { ok: false, code: 'invalid_address' }
            case 1101: // template not found
            case 1100:
              return { ok: false, code: 'template_not_configured' }
            default:
              return { ok: false, code: 'rejected' }
          }
        }
        return classifyHttpStatus(
          res.status === 200 ? 502 : res.status,
          retryAfterMs(res.headers.get('retry-after')),
        )
      } catch (e) {
        return networkFailure(e)
      }
    },
  }
}
