/**
 * Deployment checks (ADR 0034): extensions reachable, roles grantable, migrations current.
 *   pnpm db:check                    every service's roles
 *   pnpm db:check --service worker   one service (repeatable)
 * Prints a JSON report (no secrets) and exits 1 on any problem.
 */
import postgres from 'postgres'
import {
  checkDatabase,
  classifyDatabaseUrl,
  describeConnection,
  driverOptions,
  parseCheckArgs,
  postgresRunner,
} from '../src/db/portability'

const { services } = parseCheckArgs(process.argv.slice(2))
const url = process.env.DATABASE_URL
if (!url || url.startsWith('pglite:')) {
  console.error('db:check: set DATABASE_URL to a postgres:// URL')
  process.exit(1)
}
const info = classifyDatabaseUrl(url, process.env.DATABASE_POOL_MODE)
const client = postgres(url, { max: 1, onnotice: () => {}, ...driverOptions(info) })
try {
  const report = await checkDatabase(postgresRunner(client), { services })
  console.log(
    JSON.stringify({ connection: describeConnection(info), services, ...report }, null, 2),
  )
  process.exitCode = report.ok ? 0 : 1
} finally {
  await client.end()
}
