import { smsFromEnv, type SmsEnv } from '../../sms/env'
import type { SmsCaps } from '../../sms/domain/budget'
import { postmarkEmailChannel } from './email-postmark'
import { fcmClient } from './fcm'
import { mobilePushChannel } from './mobile-push'
import { smsChannel } from './sms'
import type { ChannelRegistry, FetchLike } from './types'
import { webPushChannel } from './web-push'

export type NotificationEnv = SmsEnv & {
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
  FCM_SERVICE_ACCOUNT_JSON?: string
  POSTMARK_SERVER_TOKEN?: string
  NOTIFY_EMAIL_FROM?: string
  POSTMARK_MESSAGE_STREAM?: string
}

/**
 * The real adapters from the environment (ADR 0030): web push, push to the
 * mobile app (FCM, ADR 0082), SMS (eSMS) and email. Zalo is not a player channel. Missing keys -> `channel_not_configured` on send. `smsCaps` are
 * the cost guards the worker enforces before each SMS.
 */
export function channelsFromEnv(
  env: NotificationEnv,
  fetch?: FetchLike,
): {
  channels: ChannelRegistry
  smsCaps: SmsCaps
  describe: Record<string, string | boolean | number>
} {
  const sms = smsFromEnv(env, { fetch: fetch as typeof globalThis.fetch | undefined })
  const channels: ChannelRegistry = {
    web_push: webPushChannel({
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
      fetch,
    }),
    mobile_push: mobilePushChannel(
      fcmClient({ serviceAccountJson: env.FCM_SERVICE_ACCOUNT_JSON, fetch }),
    ),
    sms: smsChannel({ provider: sms.provider }),
    email: postmarkEmailChannel({
      serverToken: env.POSTMARK_SERVER_TOKEN,
      from: env.NOTIFY_EMAIL_FROM,
      messageStream: env.POSTMARK_MESSAGE_STREAM,
      fetch,
    }),
  }
  // Configuration summary for logs: never values, only whether each channel is usable.
  return {
    channels,
    smsCaps: sms.caps,
    describe: {
      web_push: channels.web_push.configured,
      mobile_push: channels.mobile_push.configured,
      sms: channels.sms.configured,
      smsDeliveryReports: sms.describe.deliveryReports!,
      smsPerUserPerDay: sms.caps.perUserPerDay,
      smsDailyBudget: sms.caps.globalPerDay,
      email: channels.email.configured,
    },
  }
}
