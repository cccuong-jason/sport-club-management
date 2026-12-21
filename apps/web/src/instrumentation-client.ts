/**
 * Browser observability. Both SDKs load lazily and only when their public key
 * is configured, so they cost nothing on first load and nothing at all
 * without keys. Neither sees the Games map's location parameters (`box`, `lat`,
 * `lng`): they are scrubbed from every event first (ADR 0055).
 */
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN
const posthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY

if (sentryDsn) {
  void Promise.all([import('@sentry/nextjs'), import('@/lib/url-privacy')]).then(
    ([Sentry, { scrubDeep }]) =>
      Sentry.init({
        dsn: sentryDsn,
        tracesSampleRate: 0.1,
        beforeSend: (event) => scrubDeep(event),
        beforeSendTransaction: (event) => scrubDeep(event),
        beforeBreadcrumb: (crumb) => scrubDeep(crumb),
      }),
  )
}

if (posthogKey) {
  void Promise.all([import('posthog-js'), import('@/lib/url-privacy')]).then(
    ([{ default: posthog }, { LOCATION_PARAMS, scrubDeep }]) =>
      posthog.init(posthogKey, {
        api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://eu.i.posthog.com',
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        before_send: (event) =>
          event && {
            ...event,
            properties: scrubDeep(event.properties),
            $set: scrubDeep(event.$set),
            $set_once: scrubDeep(event.$set_once),
          },
        // PostHog's own URL masking as well, for what it reads from location.href itself.
        mask_personal_data_properties: true,
        custom_personal_data_properties: [...LOCATION_PARAMS],
      }),
  )
}
