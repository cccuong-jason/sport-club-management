import 'server-only'
import { isWebPushConfigured, type WebPushConfig } from '@scm/core'

/** The keys of web push (ADR 0030), the same as the API's and the worker's. They never leave the server. */
export const webPushConfig = (): WebPushConfig => ({
  publicKey: process.env.VAPID_PUBLIC_KEY,
  privateKey: process.env.VAPID_PRIVATE_KEY,
  subject: process.env.VAPID_SUBJECT,
})

/** The public one, which a browser needs to subscribe. Null without all three: then no switch is shown. */
export function pushPublicKey(): string | null {
  const cfg = webPushConfig()
  return isWebPushConfigured(cfg) ? cfg.publicKey! : null
}
