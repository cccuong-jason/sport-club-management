/**
 * Exports our data for a move to another Postgres server (ADR 0034, docs/engineering/deployment.md).
 *   EXPORT_DATABASE_URL=postgres://...:5432/postgres pnpm db:export --out ./scm-dump [--with-queue]
 * Falls back to DATABASE_URL. Needs a session connection (Supabase port 5432) and pg_dump of
 * at least the server's major version on PATH (or PG_DUMP).
 */
import { parseArgs } from 'node:util'
import {
  assertSessionConnection,
  classifyDatabaseUrl,
  exportDatabase,
  spawnTool,
} from '../src/db/portability'
import { openSingleConnection } from '../src/db/postgres'

const { values } = parseArgs({
  options: { out: { type: 'string' }, 'with-queue': { type: 'boolean', default: false } },
})
const url = process.env.EXPORT_DATABASE_URL ?? process.env.DATABASE_URL
if (!url || url.startsWith('pglite:') || !values.out) {
  console.error('db:export: set EXPORT_DATABASE_URL (or DATABASE_URL) and pass --out <dir>')
  process.exit(1)
}
assertSessionConnection(classifyDatabaseUrl(url, process.env.DATABASE_POOL_MODE), 'export')
const conn = openSingleConnection(url)
try {
  const m = await exportDatabase({
    url,
    run: conn.run,
    outDir: values.out,
    includeQueue: values['with-queue'],
    tool: spawnTool,
  })
  const rows = m.tables.reduce((n, t) => n + t.rows, 0)
  console.log(
    JSON.stringify({
      event: 'exported',
      tables: m.tables.length,
      rows,
      migrations: m.migrations.count,
      extensions: m.extensions,
      bytes: m.files.data.bytes + (m.files.queue?.bytes ?? 0),
    }),
  )
} finally {
  await conn.end()
}
