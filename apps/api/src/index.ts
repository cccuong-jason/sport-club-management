import { serve } from '@hono/node-server'
import {
  createDatabase,
  messengerFromEnv,
  venueTruthObservationSink,
  type Database,
} from '@scm/core'
import { createApp } from './app'
import { clerkAuthenticator, disabledAuthenticator } from './auth'
import { internalAuthFromEnv } from './internal-auth'
import { initObservability } from './observability'

await initObservability()

async function database(url: string | undefined): Promise<Database | null> {
  if (!url) return null
  if (url.startsWith('pglite://')) {
    const { createPgliteDatabase } = await import('@scm/core/pglite')
    return createPgliteDatabase(url)
  }
  return createDatabase(url)
}

const db = await database(process.env.DATABASE_URL)
const auth =
  db && process.env.CLERK_SECRET_KEY
    ? clerkAuthenticator(db, {
        secretKey: process.env.CLERK_SECRET_KEY,
        authorizedParties: process.env.CLERK_AUTHORIZED_PARTIES?.split(',').filter(Boolean),
      })
    : disabledAuthenticator
if (!db) console.warn('api: DATABASE_URL is not set; data routes answer 500')
if (auth === disabledAuthenticator)
  console.warn('api: Clerk is not configured; signed-in routes answer 401')

const internal = internalAuthFromEnv()
for (const name of internal.ignored) console.warn(`api: ignored ${name} (token shorter than 32)`)
if (internal.configured === 0) console.warn('api: no internal tokens; /internal answers 401')

const { messenger, configured: channels } = messengerFromEnv(process.env)
if (channels.length === 0)
  console.warn('api: no venue messenger configured; inquiries and claim codes answer 503')
if (!process.env.VENUE_CLAIM_CODE_SECRET)
  console.warn('api: VENUE_CLAIM_CODE_SECRET is not set; venue claims answer 503')

const port = Number(process.env.PORT ?? 4000)
const hostname = process.env.HOST ?? '127.0.0.1'

serve(
  {
    fetch: createApp({
      db,
      auth,
      internalAuth: internal.auth,
      messenger,
      claimCodeSecret: process.env.VENUE_CLAIM_CODE_SECRET,
      // Public by design: browsers need it to subscribe. The private key stays in the worker.
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
      ...(db ? { venueSink: venueTruthObservationSink(db) } : {}),
    }).fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(`api listening on http://${info.address}:${info.port}`)
  },
)
