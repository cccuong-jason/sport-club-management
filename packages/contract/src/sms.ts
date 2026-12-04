import { z } from 'zod'

/*
 * SMS (ADR 0030): critical player notifications and venue owner-claim codes go out as
 * brandname SMS through one provider. Providers report delivery back on a webhook.
 */

/** Providers with an adapter. `fake` is the in-memory one (tests, local runs). */
export const SmsProviderId = z.enum(['esms', 'fake'])
export type SmsProviderId = z.infer<typeof SmsProviderId>

/** Why an SMS was sent. Mirrored by a CHECK constraint (parity test). */
export const SmsPurpose = z.enum(['notification', 'otp'])
export type SmsPurpose = z.infer<typeof SmsPurpose>

/**
 * An SMS's state: `accepted` by the provider, then `delivered` or `failed` from its delivery
 * report. Terminal states never change back. Mirrored by a CHECK constraint (parity test).
 */
export const SmsStatus = z.enum(['accepted', 'delivered', 'failed'])
export type SmsStatus = z.infer<typeof SmsStatus>

/** Normalised delivery report status (the provider's own code is kept next to it). */
export const SmsReportStatus = z.enum(['delivered', 'failed', 'pending'])
export type SmsReportStatus = z.infer<typeof SmsReportStatus>

export const SmsWebhookParams = z.object({ provider: SmsProviderId })

export const SmsWebhookQuery = z.object({
  /** Shared secret in the callback URL (providers do not sign their callbacks). */
  token: z.string().min(1).max(256).optional(),
})

/** What the webhook answers: how many reports were new and how many were replays. */
export const SmsWebhookAck = z.object({
  received: z.number().int().nonnegative(),
  duplicates: z.number().int().nonnegative(),
  unmatched: z.number().int().nonnegative(),
})
export type SmsWebhookAck = z.infer<typeof SmsWebhookAck>

export const SmsProblemCode = z.enum([
  /** The webhook token is missing or wrong. */
  'webhook_unauthorized',
  /** The body is not a delivery report this provider sends. */
  'webhook_malformed',
  /** No SMS provider (or no webhook token) is configured. */
  'sms_not_configured',
])
export type SmsProblemCode = z.infer<typeof SmsProblemCode>
