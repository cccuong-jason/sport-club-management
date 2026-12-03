/**
 * Discovery read model maintenance (ADR 0027).
 *   pnpm --filter @scm/core discovery:refresh         incremental (changed venues only)
 *   pnpm --filter @scm/core discovery:refresh --all   rebuild every row
 * Run after ingest batches and after the daily venue recompute.
 */
import { refreshVenueSearch } from '../src/discovery'
import { createDatabase } from '../src/db/postgres'
import type { Database } from '../src/db/client'

async function open(url: string): Promise<Database> {
  if (url.startsWith('pglite://')) {
    const { createPgliteDatabase } = await import('../src/db/pglite')
    return createPgliteDatabase(url)
  }
  return createDatabase(url)
}

const url = process.env.DATABASE_URL
if (!url) {
  console.error('discovery: DATABASE_URL is not set')
  process.exit(1)
}
const db = await open(url)
const started = Date.now()
const result = await refreshVenueSearch(
  db,
  { kind: 'service', id: 'discovery-refresh' },
  { all: process.argv.includes('--all') },
)
console.log(
  `discovery: scanned ${result.scanned}, upserted ${result.upserted}, removed ${result.removed} in ${Date.now() - started} ms`,
)
process.exit(0)
