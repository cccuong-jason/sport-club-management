import { vnMobileOrNull } from '@scm/contract'
import type { Tx } from '../db/client'
import { uuidv7 } from '../db/uuidv7'
import type { SendResult } from '../venue-verification/messenger'
import { DEFAULT_SMS_CAPS, type SmsCaps } from './domain/budget'
import { renderSms, SMS_TEMPLATES, type SmsTemplateSet } from './domain/templates'
import type { SmsProvider } from './provider'
import { recordSms, reserveSmsSlot } from './repository/usage'

/*
 * One-time codes by SMS (ADR 0030): venue owner claims send their code to the venue's
 * listed mobile number, and phone verification to the user's own number (ADR 0041),
 * through the SMS provider. Zalo is no longer used for codes. The send
 * runs inside the caller's transaction: the budget unit and the record roll back with it.
 */

export type OtpSendInput = {
  /** E.164 (any Vietnamese spelling is normalised; landlines are refused). */
  to: string
  /** Template message key, e.g. `VenueClaim.codeMessage.v1`. */
  messageKey: string
  params: Record<string, string | number>
  /** What the code is for: a venue claim, or the user's own phone verification (ADR 0041). */
  claimId?: string
  phoneVerificationId?: string
  at: Date
}

export interface OtpSender {
  /** Whether a provider with keys is behind it. */
  readonly configured: boolean
  readonly id: string
  send(tx: Tx, input: OtpSendInput): Promise<SendResult>
}

/** No provider: every code request is refused before anything is stored. */
export const unconfiguredOtpSender: OtpSender = {
  configured: false,
  id: 'none',
  send: async () => ({ ok: false, reason: 'unavailable', providerCode: 'not_configured' }),
}

export function smsOtpSender(opts: {
  provider: SmsProvider
  caps?: SmsCaps
  templates?: SmsTemplateSet
  newId?: () => string
}): OtpSender {
  const caps = opts.caps ?? DEFAULT_SMS_CAPS
  return {
    configured: opts.provider.configured,
    id: `sms:${opts.provider.id}`,
    async send(tx, input) {
      const to = vnMobileOrNull(input.to)
      if (!to) return { ok: false, reason: 'invalid_recipient', providerCode: 'not_mobile' }
      const rendered = renderSms(input.messageKey, input.params, opts.templates ?? SMS_TEMPLATES)
      if (!rendered.ok) return { ok: false, reason: 'rejected', providerCode: rendered.code }
      const refusal = await reserveSmsSlot(tx, { at: input.at, userId: null, caps })
      if (refusal) return { ok: false, reason: 'unavailable', providerCode: refusal }
      const id = opts.newId?.() ?? uuidv7(input.at.getTime())
      const r = await opts.provider.send({ to, text: rendered.text, requestId: id })
      if (!r.ok) {
        return {
          ok: false,
          reason:
            r.failure === 'invalid_number'
              ? 'invalid_recipient'
              : r.failure === 'rejected' || r.failure === 'template_not_registered'
                ? 'rejected'
                : 'unavailable',
          providerCode: r.providerCode ?? r.failure,
        }
      }
      await recordSms(tx, {
        id,
        purpose: 'otp',
        messageKey: input.messageKey,
        provider: opts.provider.id,
        providerMessageId: r.providerMessageId,
        to,
        segments: rendered.segments,
        at: input.at,
        claimId: input.claimId ?? null,
        phoneVerificationId: input.phoneVerificationId ?? null,
      })
      return { ok: true, providerMessageId: r.providerMessageId ?? `request:${id}` }
    },
  }
}
