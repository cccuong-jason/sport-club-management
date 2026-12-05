/**
 * Imports a dump from `pnpm db:export` into a fresh database (ADR 0034).
 *   IMPORT_DATABASE_URL=postgres://... pnpm db:import --from ./scm-dump
 *   IMPORT_DATABASE_URL=postgres://... pnpm db:import --from ./scm-dump --verify-only
 * Falls back to DATABASE_URL. Bootstraps roles, runs the migrations of this checkout (which
 * must match the dump), loads the data and verifies row counts and the migration journal.
 * Exits 1 when verification fails.
 */
import { parseArgs } from 'node:util'
import {
  assertSessionConnection,
  classifyDatabaseUrl,
  importDatabase,
  readDump,
  spawnTool,
  verifyAgainstManifest,
  type VerifyReport,
} from '../src/db/portability'
import { runMigrations } from '../src/db/migrate'
import { openSingleConnection } from '../src/db/postgres'

const { values } = parseArgs({
  options: { from: { type: 'string' }, 'verify-only': { type: 'boolean', default: false } },
})
const url = process.env.IMPORT_DATABASE_URL ?? process.env.DATABASE_URL
if (!url || url.startsWith('pglite:') || !values.from) {
  console.error('db:import: set IMPORT_DATABASE_URL (or DATABASE_URL) and pass --from <dir>')
  process.exit(1)
}
assertSessionConnection(classifyDatabaseUrl(url, process.env.DATABASE_POOL_MODE), 'import')
const log = (e: Record<string, unknown>) => console.log(JSON.stringify(e))
const conn = openSingleConnection(url)
let report: VerifyReport
try {
  report = values['verify-only']
    ? await verifyAgainstManifest(conn.run, await readDump(values.from))
    : await importDatabase({
        url,
        run: conn.run,
        inDir: values.from,
        tool: spawnTool,
        migrate: () => runMigrations(url),
        log,
      })
} finally {
  await conn.end()
}
log({ event: 'verification', ...report })
process.exitCode = report.ok ? 0 : 1
