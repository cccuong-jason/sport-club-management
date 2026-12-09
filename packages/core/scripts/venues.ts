/**
 * Venue truth jobs against DATABASE_URL (postgres:// or pglite://dir):
 *   tsx scripts/venues.ts recompute   daily: judge closure hints (ADR 0040), then refresh
 *                                     decayed confidences and statuses
 *   tsx scripts/venues.ts seed        ingest the synthetic fixture district (dev/demo only)
 * The login role must be allowed to SET ROLE scm_venue_writer (ADR 0015).
 */
import type { Database } from '../src/db/client'
import { createDatabase } from '../src/db/postgres'
import { buildDistrictFixture } from '../src/venue-truth/fixtures'
import {
  evaluateVenueClosures,
  ingestCandidate,
  recomputeVenueTruth,
  type VenueActor,
} from '../src/venue-truth'

const [command] = process.argv.slice(2)
const url = process.env.DATABASE_URL
if (!url || (command !== 'recompute' && command !== 'seed')) {
  console.error('usage: DATABASE_URL=... tsx scripts/venues.ts <recompute|seed>')
  process.exit(1)
}

const db: Database = url.startsWith('pglite:')
  ? await import('../src/db/pglite').then((m) => m.createPgliteDatabase(url))
  : createDatabase(url, { max: 2 })
const actor: VenueActor = { kind: 'service', id: `job:${command}` }

if (command === 'recompute') {
  const c = await evaluateVenueClosures(db, actor)
  console.log(`closures: judged ${c.evaluated} venues, ${c.flagged} flagged, ${c.cleared} cleared`)
  const r = await recomputeVenueTruth(db, actor)
  console.log(
    `venues: recomputed ${r.venues} venues, ${r.facts} facts, ${r.statusChanges.length} status changes`,
  )
} else {
  const counts: Record<string, number> = {}
  for (const c of buildDistrictFixture(new Date())) {
    const r = await ingestCandidate(db, actor, c)
    counts[r.outcome] = (counts[r.outcome] ?? 0) + 1
  }
  console.log(`venues: seeded fixture district ${JSON.stringify(counts)}`)
}
process.exit(0)
