import type { SmsProviderId, SmsReportStatus } from '@scm/contract'

/*
 * One SMS provider behind an interface (ADR 0030). Adapters never throw for provider
 * problems: they classify them. Real adapters without their keys answer `not_configured`.
 */

export type SmsSendRequest = {
  /** E.164 Vietnamese mobile (+84...). */
  to: string
  /** Plain GSM-7 text, already rendered from a template. */
  text: string
  /** Our id for this SMS (sms_messages.id): providers that support it de-duplicate on it. */
  requestId: string
}

export type SmsSendFailure =
  | 'not_configured'
  | 'invalid_number'
  | 'template_not_registered'
  | 'rejected'
  | 'insufficient_balance'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'

export type SmsSendResult =
  /** Null id: the provider already had this request id (an earlier attempt went through). */
  | { ok: true; providerMessageId: string | null }
  | {
      ok: false
      failure: SmsSendFailure
      /** The provider's own code, for operators (never a secret, never message text). */
      providerCode: string | null
      retryAfterMs?: number | null
    }

/** One delivery report, normalised. */
export type SmsDeliveryReport = {
  providerMessageId: string
  status: SmsReportStatus
  /** The provider's status code as sent (short, kept for operators). */
  providerStatus: string
}

/** A delivery report request as the webhook received it. */
export type SmsReportInput = {
  body: unknown
  query: Readonly<Record<string, string>>
}

export interface SmsProvider {
  readonly id: SmsProviderId
  readonly configured: boolean
  send(request: SmsSendRequest): Promise<SmsSendResult>
  /** The reports in a callback request, or null when it is not one this provider sends. */
  parseReports(input: SmsReportInput): SmsDeliveryReport[] | null
}

/** Failures worth trying again later (the message may still be useful). */
export function isRetryableSmsFailure(f: SmsSendFailure): boolean {
  return f === 'rate_limited' || f === 'unavailable' || f === 'timeout'
}
