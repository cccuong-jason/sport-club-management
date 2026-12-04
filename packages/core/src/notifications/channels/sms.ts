import { vnMobileOrNull } from '@scm/contract'
import { renderSms, SMS_TEMPLATES, type SmsTemplateSet } from '../../sms/domain/templates'
import type { SmsProvider, SmsSendFailure } from '../../sms/provider'
import type { DeliveryErrorCode } from '@scm/contract'
import type { ChannelResult, NotificationChannel, OutboundNotification } from './types'

/** Provider failures as delivery error codes (retryable ones are retried by the worker). */
const FAILURES: Record<SmsSendFailure, DeliveryErrorCode> = {
  not_configured: 'channel_not_configured',
  invalid_number: 'invalid_address',
  template_not_registered: 'template_not_configured',
  rejected: 'rejected',
  // Retried: a top-up fixes it, and the message may still be useful by then.
  insufficient_balance: 'provider_unavailable',
  rate_limited: 'rate_limited',
  unavailable: 'provider_unavailable',
  timeout: 'timeout',
}

/**
 * SMS as a notification channel (ADR 0030): the message key's template from
 * config/sms-templates.vi.json, rendered in plain GSM-7, to the recipient's mobile number.
 * The delivery id is the request id. Cost guards are the worker's (it reserves a unit before calling send); this adapter only
 * renders and sends. Keys without a template are `template_not_configured` (permanent).
 */
export function smsChannel(opts: {
  provider: SmsProvider
  templates?: SmsTemplateSet
}): NotificationChannel {
  return {
    kind: 'sms',
    configured: opts.provider.configured,
    async send(msg: OutboundNotification): Promise<ChannelResult> {
      if (!opts.provider.configured) return { ok: false, code: 'channel_not_configured' }
      const to = vnMobileOrNull(msg.recipient.phone)
      if (!to) return { ok: false, code: msg.recipient.phone ? 'invalid_address' : 'no_address' }
      const rendered = renderSms(msg.messageKey, msg.params, opts.templates ?? SMS_TEMPLATES)
      if (!rendered.ok) {
        return {
          ok: false,
          code:
            rendered.code === 'template_not_configured' ? 'template_not_configured' : 'rejected',
        }
      }
      // The delivery id is the provider's request id: a retry after a lost answer (or a lease
      // recovery) is recognised by the provider as the same SMS, not sent twice.
      const id = msg.deliveryId
      const r = await opts.provider.send({ to, text: rendered.text, requestId: id })
      if (!r.ok)
        return { ok: false, code: FAILURES[r.failure], retryAfterMs: r.retryAfterMs ?? null }
      return {
        ok: true,
        providerMessageId: r.providerMessageId,
        sms: {
          id,
          provider: opts.provider.id,
          providerMessageId: r.providerMessageId,
          segments: rendered.segments,
          to,
        },
      }
    },
  }
}
