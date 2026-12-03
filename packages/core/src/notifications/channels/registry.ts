import { RULE_MESSAGE_KEYS } from '../domain/rules'
import { postmarkEmailChannel } from './email-postmark'
import type { ChannelRegistry, FetchLike } from './types'
import { webPushChannel } from './web-push'
import { zaloZnsChannel } from './zalo-zns'

export type NotificationEnv = {
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
  ZALO_ZNS_ACCESS_TOKEN?: string
  /** JSON object: message key -> approved ZNS template id. */
  ZALO_ZNS_TEMPLATES?: string
  POSTMARK_SERVER_TOKEN?: string
  NOTIFY_EMAIL_FROM?: string
  POSTMARK_MESSAGE_STREAM?: string
}

/**
 * Parses ZALO_ZNS_TEMPLATES: `key=id` pairs separated by commas, the same format venue
 * verification reads from this variable (one map for both; keys do not overlap). A malformed
 * pair is reported, not thrown, and the variable is then ignored for notifications.
 */
export function parseZnsTemplates(raw: string | undefined): {
  templates: Record<string, string>
  invalid: boolean
} {
  const templates: Record<string, string> = {}
  for (const pair of (raw ?? '').split(',')) {
    if (!pair.trim()) continue
    const parts = pair.split('=').map((x) => x.trim())
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { templates: {}, invalid: true }
    templates[parts[0]] = parts[1]
  }
  return { templates, invalid: false }
}

/** The real adapters from the environment. Missing keys -> `channel_not_configured` on send. */
export function channelsFromEnv(
  env: NotificationEnv,
  fetch?: FetchLike,
): { channels: ChannelRegistry; describe: Record<string, string | boolean | number> } {
  const zns = parseZnsTemplates(env.ZALO_ZNS_TEMPLATES)
  const channels: ChannelRegistry = {
    web_push: webPushChannel({
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
      fetch,
    }),
    zalo: zaloZnsChannel({
      accessToken: env.ZALO_ZNS_ACCESS_TOKEN,
      templates: zns.templates,
      fetch,
    }),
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
    describe: {
      web_push: channels.web_push.configured,
      zalo: channels.zalo.configured,
      // The variable is shared with venue verification: count only notification keys.
      zaloTemplates: RULE_MESSAGE_KEYS.filter((k) => k in zns.templates).length,
      zaloTemplatesInvalid: zns.invalid,
      email: channels.email.configured,
    },
  }
}
