import type { Instrumentation } from 'next'

/**
 * Server-side observability. Sentry is initialised only when SENTRY_DSN is
 * set; without it every hook here is a no-op.
 */
export async function register() {
  if (!process.env.SENTRY_DSN) return
  const Sentry = await import('@sentry/nextjs')
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0.1),
    // Bodies hold what people type and, for a route, where they are (ADR 0067): never sent.
    dataCollection: { httpBodies: [] },
  })
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!process.env.SENTRY_DSN) return
  const Sentry = await import('@sentry/nextjs')
  Sentry.captureRequestError(...args)
}
