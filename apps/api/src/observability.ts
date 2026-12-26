type Reporter = (err: unknown) => void

let reporter: Reporter = () => {}

/** Wires Sentry when SENTRY_DSN is set; otherwise error reporting is a no-op. */
export async function initObservability(env: NodeJS.ProcessEnv = process.env) {
  if (!env.SENTRY_DSN) return false
  const Sentry = await import('@sentry/node')
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: 0.1,
    // Bodies hold what people type and, for a route, where they are (ADR 0067): never sent.
    dataCollection: { httpBodies: [] },
  })
  reporter = (err) => Sentry.captureException(err)
  return true
}

export function reportError(err: unknown) {
  reporter(err)
}
