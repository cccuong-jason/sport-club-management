import { smsCapsFromEnv, type SmsCaps } from './domain/budget'
import type { SmsProvider } from './provider'
import { esmsProvider } from './providers/esms'

export type SmsEnv = {
  /** `esms` (default when its keys are set) or `none`. */
  SMS_PROVIDER?: string
  ESMS_API_KEY?: string
  ESMS_SECRET_KEY?: string
  ESMS_BRANDNAME?: string
  /** `true`/`1`: eSMS sandbox (nothing delivered or charged). */
  ESMS_SANDBOX?: string
  /** Public base URL of the API, for the delivery report callback (https). */
  SMS_CALLBACK_BASE_URL?: string
  /** Shared secret in the callback URL (at least 32 characters). */
  SMS_WEBHOOK_TOKEN?: string
  SMS_PER_USER_PER_DAY?: string
  SMS_DAILY_BUDGET?: string
}

export const MIN_SMS_WEBHOOK_TOKEN_LENGTH = 32

/** The webhook token if it is long enough, else null (the webhook then answers 503). */
export function smsWebhookToken(env: SmsEnv): string | null {
  const t = env.SMS_WEBHOOK_TOKEN?.trim()
  return t && t.length >= MIN_SMS_WEBHOOK_TOKEN_LENGTH ? t : null
}

/**
 * The SMS provider and caps from the environment. Without keys the provider is still
 * returned (configured: false) and refuses every send with `not_configured`. `describe`
 * holds booleans and numbers only, never a value of a secret.
 */
export function smsFromEnv(
  env: SmsEnv,
  opts: { fetch?: typeof fetch } = {},
): { provider: SmsProvider; caps: SmsCaps; describe: Record<string, string | boolean | number> } {
  const choice = (env.SMS_PROVIDER ?? 'esms').trim() || 'esms'
  const token = smsWebhookToken(env)
  const base = env.SMS_CALLBACK_BASE_URL?.trim().replace(/\/+$/, '')
  const callbackUrl =
    token && base?.startsWith('https://')
      ? `${base}/v1/webhooks/sms/esms?token=${encodeURIComponent(token)}`
      : undefined
  const provider = esmsProvider({
    apiKey: choice === 'esms' ? env.ESMS_API_KEY : undefined,
    secretKey: choice === 'esms' ? env.ESMS_SECRET_KEY : undefined,
    brandname: env.ESMS_BRANDNAME,
    sandbox: env.ESMS_SANDBOX === 'true' || env.ESMS_SANDBOX === '1',
    callbackUrl,
    fetch: opts.fetch,
  })
  const caps = smsCapsFromEnv(env)
  return {
    provider,
    caps,
    describe: {
      provider: choice === 'esms' ? 'esms' : 'none',
      configured: provider.configured,
      deliveryReports: Boolean(callbackUrl),
      perUserPerDay: caps.perUserPerDay,
      globalPerDay: caps.globalPerDay,
    },
  }
}
