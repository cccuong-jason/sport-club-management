import { serve } from '@hono/node-server'
import {
  assertDatabaseReady,
  connectPostgres,
  DatabaseStartupError,
  databaseRunner,
  describeConnection,
  fcmClient,
  formatProblems,
  messengerFromEnv,
  reportServiceEnv,
  sharedStorageFromEnv,
  snapshotBytesFromEnv,
  smsFromEnv,
  smsOtpSender,
  smsWebhookToken,
  startupCheckEnabled,
  valhallaRouter,
  venueTruthObservationSink,
  type Database,
} from '@scm/core'
import { createApp } from './app'
import { clerkAuthenticator, disabledAuthenticator, parseAuthorizedParties } from './auth'
import { internalAuthFromEnv } from './internal-auth'
import { initObservability } from './observability'

await initObservability()

/**
 * The API keeps all database state inside transactions, so a transaction pooler (Supabase
 * port 6543) is fine; prepared statements are off there (ADR 0034). At start it checks its
 * roles, the extensions and the migrations, and refuses to serve on a problem
 * (DB_STARTUP_CHECK=false skips the check).
 */
async function database(url: string | undefined): Promise<Database | null> {
  if (!url) return null
  let db: Database
  if (url.startsWith('pglite://')) {
    const { createPgliteDatabase } = await import('@scm/core/pglite')
    db = await createPgliteDatabase(url)
  } else {
    const conn = connectPostgres(url)
    console.log(`api: database ${JSON.stringify(describeConnection(conn.info))}`)
    db = conn.db
  }
  if (startupCheckEnabled(process.env.DB_STARTUP_CHECK)) {
    try {
      await assertDatabaseReady(databaseRunner(db), { services: ['api'] })
    } catch (e) {
      if (!(e instanceof DatabaseStartupError)) throw e
      for (const p of formatProblems(e.problems)) console.error(`api: database ${p}`)
      process.exit(1)
    }
  }
  return db
}

const db = await database(process.env.DATABASE_URL)
const auth =
  db && process.env.CLERK_SECRET_KEY
    ? clerkAuthenticator(db, {
        secretKey: process.env.CLERK_SECRET_KEY,
        authorizedParties: parseAuthorizedParties(process.env.CLERK_AUTHORIZED_PARTIES),
      })
    : disabledAuthenticator
if (!db) console.warn('api: DATABASE_URL is not set; data routes answer 500')
if (auth === disabledAuthenticator)
  console.warn('api: Clerk is not configured; signed-in routes answer 401')

const internal = internalAuthFromEnv()
for (const name of internal.ignored) console.warn(`api: ignored ${name} (token shorter than 32)`)
if (internal.configured === 0) console.warn('api: no internal tokens; /internal answers 401')

// Contacting venues is off unless VENUE_INQUIRIES=true (ADR 0045): without it the messenger
// is the unconfigured one, so an operator's inquiry answers 503 and nothing is sent.
const inquiriesOn = /^(1|true)$/.test(process.env.VENUE_INQUIRIES ?? '')
const { messenger, configured: channels } = inquiriesOn
  ? messengerFromEnv(process.env)
  : messengerFromEnv({})
if (channels.length === 0)
  console.warn('api: venue inquiries off or no messenger configured; inquiries answer 503')
// SMS (ADR 0030): claim codes, and the delivery report webhook.
const sms = smsFromEnv(process.env)
if (!sms.provider.configured)
  console.warn('api: no SMS provider configured; claim codes answer 503')
const webhookToken = smsWebhookToken(process.env)
if (!webhookToken)
  console.warn('api: SMS_WEBHOOK_TOKEN is not set (>= 32 chars); SMS reports answer 503')
if (!process.env.VENUE_CLAIM_CODE_SECRET)
  console.warn('api: VENUE_CLAIM_CODE_SECRET is not set; venue claims answer 503')
// Phone verification (ADR 0041): codes by SMS, HMAC-hashed with this secret.
if (!process.env.PHONE_VERIFICATION_SECRET)
  console.warn('api: PHONE_VERIFICATION_SECRET is not set (>= 32 chars); phone codes answer 503')
// Committing to a deposit needs a verified phone. REQUIRE_VERIFIED_PHONE, when set, wins over
// the config store's phone_verification.requireVerifiedPhoneForDeposits (on by default).
const requireVerifiedPhoneEnv = (process.env.REQUIRE_VERIFIED_PHONE ?? '').trim().toLowerCase()
const requireVerifiedPhoneForDeposits =
  requireVerifiedPhoneEnv === '' ? undefined : !['false', '0'].includes(requireVerifiedPhoneEnv)
const otp = smsOtpSender({ provider: sms.provider, caps: sms.caps })

// The ops portal shows which secrets are set, never their values (ADR 0044).
if (db) {
  await reportServiceEnv(db, 'api', process.env).catch((e: unknown) =>
    console.warn(`api: could not report env flags (${e instanceof Error ? e.name : 'error'})`),
  )
}

const port = Number(process.env.PORT || 4000)
const hostname = process.env.HOST || '127.0.0.1'

serve(
  {
    fetch: createApp({
      db,
      auth,
      internalAuth: internal.auth,
      messenger,
      // The way to a pitch (ADR 0067); without a router the route answers 503.
      router: process.env.ROUTER_URL ? valhallaRouter({ url: process.env.ROUTER_URL }) : null,
      otp,
      requireVerifiedPhoneForDeposits,
      phone: {
        otp,
        codeSecret: process.env.PHONE_VERIFICATION_SECRET,
        // Budgets and tunables come from the config store per request (ADR 0044).
      },
      sms: { provider: sms.provider, webhookToken },
      claimCodeSecret: process.env.VENUE_CLAIM_CODE_SECRET,
      // Pictures of player cards (ADR 0076), in the same bucket as the web app's uploads.
      storage: sharedStorageFromEnv(process.env),
      // Public by design: browsers need it to subscribe.
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
      // The test push signs with the private key too (ADR 0030); without it the test answers 503.
      webPush: {
        publicKey: process.env.VAPID_PUBLIC_KEY,
        privateKey: process.env.VAPID_PRIVATE_KEY,
        subject: process.env.VAPID_SUBJECT,
      },
      // The test push to the mobile app (ADR 0082); without it the test answers 503.
      fcm: fcmClient({ serviceAccountJson: process.env.FCM_SERVICE_ACCOUNT_JSON }),
      // Shown in the inquiry agent's settings; the worker enforces it (ADR 0032).
      killSwitch: ['true', '1'].includes(process.env.INQUIRY_AGENT_KILL_SWITCH ?? ''),
      // Canonical URLs of SEO page payloads (ADR 0043); the web's public origin.
      siteUrl: process.env.NEXT_PUBLIC_APP_URL || undefined,
      ...(db ? { venueSink: venueTruthObservationSink(db) } : {}),
      snapshotBytes: db ? snapshotBytesFromEnv(db, process.env) : null,
    }).fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(`api listening on http://${info.address}:${info.port}`)
  },
)
