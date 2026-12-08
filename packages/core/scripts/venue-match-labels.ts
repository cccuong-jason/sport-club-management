/**
 * Exports operator decisions of the venue match review queue as evaluation pairs (ADR 0037):
 *   DATABASE_URL=... tsx scripts/venue-match-labels.ts > labels.json
 * The output has the format of test/fixtures/venue-match-eval.json, so reviewed real pairs
 * can be added to the evaluation set (after checking them for personal data: phone numbers
 * of venues are business contacts, but review before committing).
 */
import type { Database } from '../src/db/client'
import { createDatabase } from '../src/db/postgres'
import { labelsToEvalPairs, listVenueMatchLabels } from '../src/venue-resolution'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('usage: DATABASE_URL=... tsx scripts/venue-match-labels.ts')
  process.exit(1)
}
const db: Database = url.startsWith('pglite:')
  ? await import('../src/db/pglite').then((m) => m.createPgliteDatabase(url))
  : createDatabase(url, { max: 1 })
const labels = await listVenueMatchLabels(db, { kind: 'operator', id: 'label-export' })
const pairs = labelsToEvalPairs(labels)
process.stdout.write(
  `${JSON.stringify({ version: 1, source: 'operator_labels', pairs }, null, 2)}\n`,
)
console.error(`venue-match-labels: ${labels.length} labels -> ${pairs.length} pairs`)
process.exit(0)
