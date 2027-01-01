/**
 * Discovery schema checks that complement `schema-drift.int.test.ts`:
 *
 * 1. Snapshot level: given every schema file, drizzle-kit would generate no new migration on
 *    top of the last committed snapshot (a schema file changed without `pnpm db:generate`, or
 *    a snapshot was edited by hand).
 * 2. The discovery tables (club-owned and read models) have RLS enabled and forced.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateDrizzleJson, generateMigration, type DrizzleSnapshotJSON } from 'drizzle-kit/api'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as crawlRegistry from '../src/db/crawl-registry-schema'
import * as crawlCoverage from '../src/db/crawl-coverage-schema'
import * as venueResolution from '../src/db/venue-resolution-schema'
import * as playerCard from '../src/db/player-card-schema'
import * as playerPreferences from '../src/db/player-preferences-schema'
import * as playerSports from '../src/db/player-sports-schema'
import * as playerStrengths from '../src/db/player-strengths-schema'
import * as gamesSchema from '../src/db/games-schema'
import * as areasSchema from '../src/db/areas-schema'
import * as externalGamesSchema from '../src/db/external-games-schema'
import * as venueClosure from '../src/db/venue-closure-schema'
import * as resultDispute from '../src/db/result-dispute-schema'
import * as phoneVerification from '../src/db/phone-verification-schema'
import * as seo from '../src/db/seo-schema'
import * as opsPortal from '../src/db/ops-portal-schema'
import * as crawlVerification from '../src/db/crawl-verification-schema'
import * as crawler from '../src/db/crawler-schema'
import * as inquiryAgent from '../src/db/inquiry-agent-schema'
import * as social from '../src/db/social-schema'
import { MIGRATIONS_FOLDER } from '../src/db/migrate'
import * as core from '../src/db/schema'
import * as discovery from '../src/db/schema-discovery'
import * as matches from '../src/db/schema-matches'
import * as notification from '../src/db/notification-schema'
import * as ops from '../src/db/schema-ops'
import * as outbox from '../src/db/outbox-schema'
import * as sms from '../src/db/sms-schema'
import * as settlement from '../src/db/schema-settlement'
import * as storage from '../src/db/storage-schema'
import * as venue from '../src/db/venue-schema'
import * as verification from '../src/db/venue-verification-schema'
import { createTestDb, type TestDb } from './helpers/db'

const modules = {
  ...core,
  ...venue,
  ...crawler,
  ...matches,
  ...settlement,
  ...discovery,
  ...verification,
  ...outbox,
  ...notification,
  ...sms,
  ...ops,
  ...inquiryAgent,
  ...social,
  ...storage,
  ...crawlRegistry,
  ...crawlCoverage,
  ...venueResolution,
  ...playerCard,
  ...playerPreferences,
  ...playerSports,
  ...playerStrengths,
  ...gamesSchema,
  ...areasSchema,
  ...externalGamesSchema,
  ...venueClosure,
  ...resultDispute,
  ...phoneVerification,
  ...seo,
  ...opsPortal,
  ...crawlVerification,
}

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
}, 120_000)

afterAll(async () => {
  await t?.close()
})

function lastSnapshot(): DrizzleSnapshotJSON {
  const dir = join(MIGRATIONS_FOLDER, 'meta')
  const last = readdirSync(dir)
    .filter((f) => /^\d{4}_snapshot\.json$/.test(f))
    .sort()
    .at(-1)!
  return JSON.parse(readFileSync(join(dir, last), 'utf8')) as DrizzleSnapshotJSON
}

describe('discovery schema', () => {
  test('the schema files match the last migration snapshot', async () => {
    const prev = lastSnapshot()
    const cur = generateDrizzleJson(modules, prev.id)
    expect(await generateMigration(prev, cur)).toEqual([])
  })

  test('every discovery table has forced RLS', async () => {
    const rows = (
      await t.client.query<{
        relname: string
        relrowsecurity: boolean
        relforcerowsecurity: boolean
      }>(
        `select relname, relrowsecurity, relforcerowsecurity from pg_class
         where relname = any($1::text[])`,
        [[...discovery.DISCOVERY_CLUB_TABLES, ...discovery.DISCOVERY_READ_MODELS]],
      )
    ).rows
    expect(rows).toHaveLength(4)
    for (const r of rows)
      expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true])
  })
})
