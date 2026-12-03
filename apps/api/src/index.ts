import { serve } from '@hono/node-server'
import { createDatabase } from '@scm/core'
import { createApp } from './app'
import { internalAuthFromEnv } from './internal-auth'
import { initObservability } from './observability'

await initObservability()

const url = process.env.DATABASE_URL
const db = url && !url.startsWith('pglite:') ? createDatabase(url) : undefined
if (!db) console.warn('api: DATABASE_URL (postgres://) not set; venue routes answer 500')

const internal = internalAuthFromEnv()
for (const name of internal.ignored) console.warn(`api: ignored ${name} (token shorter than 32)`)
if (internal.configured === 0) console.warn('api: no internal tokens; /internal answers 401')

const port = Number(process.env.PORT ?? 4000)
const hostname = process.env.HOST ?? '127.0.0.1'

serve({ fetch: createApp({ db, internalAuth: internal.auth }).fetch, port, hostname }, (info) => {
  console.log(`api listening on http://${info.address}:${info.port}`)
})
