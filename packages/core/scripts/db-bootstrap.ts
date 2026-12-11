/**
 * Roles, extensions and grants (ADR 0034). Idempotent; `pnpm db:migrate` runs it too.
 *   pnpm db:bootstrap                                  the connected login gets every role
 *   pnpm db:bootstrap --api-login a --worker-login w --web-login x
 *   pnpm db:bootstrap --print --login postgres         print the SQL, do not connect
 * Uses DATABASE_MIGRATION_URL, else DATABASE_URL (a session connection, never port 6543).
 */
import postgres from 'postgres'
import { DB_ROLES } from '../src/db/portability/roles'
import {
  assertSessionConnection,
  bootstrapStatements,
  classifyDatabaseUrl,
  currentLogin,
  parseBootstrapArgs,
  postgresRunner,
  runBootstrap,
  searchPathFor,
} from '../src/db/portability'
import { extensionsSchemaOf } from '../src/db/migrate'

const args = parseBootstrapArgs(process.argv.slice(2))
const schema = extensionsSchemaOf({ extensionsSchema: args.extensionsSchema })

if (args.print) {
  const logins = args.logins.length ? args.logins : [{ login: 'postgres', roles: DB_ROLES }]
  for (const s of bootstrapStatements({ extensionsSchema: schema, logins })) console.log(`${s};\n`)
  process.exit(0)
}

const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL
if (!url || url.startsWith('pglite:')) {
  console.error('db:bootstrap: set DATABASE_MIGRATION_URL or DATABASE_URL to a postgres:// URL')
  process.exit(1)
}
assertSessionConnection(classifyDatabaseUrl(url, process.env.DATABASE_POOL_MODE), 'bootstrap')
const client = postgres(url, {
  max: 1,
  onnotice: () => {},
  connection: { search_path: searchPathFor(schema) },
})
try {
  const run = postgresRunner(client)
  const logins = args.logins.length
    ? args.logins
    : [{ login: await currentLogin(run), roles: DB_ROLES }]
  const n = await runBootstrap(run, { extensionsSchema: schema, logins })
  console.log(`db:bootstrap: ${n} statements applied for ${logins.map((l) => l.login).join(', ')}`)
} finally {
  await client.end()
}
