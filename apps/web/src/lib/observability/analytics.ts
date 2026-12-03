import 'server-only'
import type { PostHog } from 'posthog-node'

let client: PostHog | null | undefined

async function getClient(): Promise<PostHog | null> {
  if (client !== undefined) return client
  const key = process.env.POSTHOG_KEY ?? process.env.NEXT_PUBLIC_POSTHOG_KEY
  if (!key) return (client = null)
  const { PostHog } = await import('posthog-node')
  client = new PostHog(key, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com',
    flushAt: 1,
  })
  return client
}

/**
 * Server-side product event. No-op without a PostHog key. Never pass PII in
 * properties; use ids.
 */
export async function track(
  distinctId: string,
  event: string,
  properties: Record<string, string | number | boolean | null> = {},
) {
  const ph = await getClient()
  if (!ph) return
  ph.capture({ distinctId, event, properties })
  await ph.flush()
}
