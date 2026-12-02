/**
 * Browser observability. Both SDKs load lazily and only when their public key
 * is configured, so they cost nothing on first load and nothing at all
 * without keys.
 */
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN
const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY

if (sentryDsn) {
  void import('@sentry/nextjs').then((Sentry) =>
    Sentry.init({ dsn: sentryDsn, tracesSampleRate: 0.1 }),
  )
}

if (posthogKey) {
  void import('posthog-js').then(({ default: posthog }) =>
    posthog.init(posthogKey, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST ?? 'https://eu.i.posthog.com',
      person_profiles: 'identified_only',
      capture_pageview: 'history_change',
    }),
  )
}
