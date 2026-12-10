/**
 * Builds a fresh PGlite database for e2e runs: real migrations + a small club.
 * Run by playwright.config.ts before `next start`. Never used against Postgres.
 */
import { rm } from 'node:fs/promises'
import {
  addMemberByEmail,
  assignPenalty,
  grantStaff,
  pgContentStore,
  reportServiceEnv,
  createClub,
  createEvent,
  createMonthlyFund,
  createSeason,
  ingestCandidate,
  markAllAttendance,
  priorOf,
  DEFAULT_VENUE_TRUTH_CONFIG,
  recomputeVenueTruth,
  recordPriorProposals,
  recordVenueObservations,
  withVenueWriter,
  resolveClubContext,
  upsertUserFromIdentity,
} from '@scm/core'
import {
  createCrawlRun,
  saveCrawlSnapshots,
  syncCrawlAreas,
  syncCrawlSources,
  type CrawlSourceDefinition,
} from '@scm/core/crawler'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'

const url = process.env.DATABASE_URL ?? ''
if (!url.startsWith('pglite://')) throw new Error('e2e seed only runs against pglite://')
const dir = url.replace('pglite://', '')
await rm(dir, { recursive: true, force: true })

const db = await createPgliteDatabase(url)
await migratePglite(db)

const admin = await upsertUserFromIdentity(db, {
  clerkId: 'e2e_admin',
  email: 'admin@e2e.test',
  name: 'Tran Manager',
})
const { clubId } = await createClub(
  db,
  { userId: admin.id },
  { name: 'FC Ben Nghe', sport: 'football' },
)
const ctx = { clubId, userId: admin.id, role: 'admin' as const }

const players = [
  ['Nguyen Van An', 'an@e2e.test', 'e2e_member'],
  ['Le Binh', 'binh@e2e.test', null],
  ['Pham Chi', 'chi@e2e.test', null],
  ['Vo Dung', 'dung@e2e.test', null],
] as const
const ids: string[] = []
for (const [name, email, clerkId] of players) {
  const { userId } = await addMemberByEmail(db, ctx, { name, email, position: 'Midfielder' })
  if (clerkId) await upsertUserFromIdentity(db, { clerkId, email, name })
  ids.push(userId)
}

const season = await createSeason(db, ctx, {
  name: 'Season 2026',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
})
const past = await createEvent(db, ctx, {
  title: 'Friendly vs FC Thao Dien',
  type: 'match',
  date: '2026-11-28',
  startTime: '19:00',
  endTime: '21:00',
  location: 'Chao Lua pitch',
  seasonId: season.id,
  matchFee: 100_000,
})
await markAllAttendance(db, ctx, past.id, 'present')
await createEvent(db, ctx, {
  title: 'Fitness training',
  type: 'training',
  date: '2027-01-09',
  startTime: '18:00',
  endTime: '19:30',
  location: 'Hoa Lu pitch',
})
await createMonthlyFund(db, ctx, { title: 'December 2026 fund', amount: 200_000 })
await assignPenalty(db, ctx, { userId: ids[1]!, amount: 50_000, reason: 'Late' })

// The ops portal (ADR 0044): the club admin is also a staff admin; a few sources, areas and runs.
await grantStaff(
  db,
  { kind: 'cli', name: 'e2e', role: 'admin' },
  { email: 'admin@e2e.test', role: 'admin' },
)
const source = (id: string, over: Partial<CrawlSourceDefinition> = {}): CrawlSourceDefinition => ({
  id,
  adapter: 'web_page',
  candidateSource: 'web_page',
  description: `${id} source`,
  baseUrl: null,
  allowedPaths: [],
  rateLimitMs: 2000,
  robotsPolicy: 'respect',
  enabled: true,
  granularity: 'area',
  cellSizeKm: null,
  recrawlDays: 30,
  priority: 50,
  settings: {},
  ...over,
})
await syncCrawlSources(db, [
  source('web_page'),
  source('toplist', {
    adapter: 'directory',
    baseUrl: 'https://toplist.vn',
    candidateSource: 'directory_site',
  }),
  source('osm_extract', {
    adapter: 'osm_extract',
    candidateSource: 'osm',
    settings: { licence: 'ODbL-1.0', attribution: 'OpenStreetMap contributors' },
  }),
])
await syncCrawlAreas(db, [
  {
    id: 'hcmc-district-7',
    name: 'District 7',
    nameEn: 'District 7',
    kind: 'district',
    provinceId: 'ho-chi-minh',
  },
  { id: 'ha-noi', name: 'Ha Noi', nameEn: 'Hanoi', kind: 'city', provinceId: 'ha-noi' },
])
const crawlRun = await createCrawlRun(db, {
  areaId: 'hcmc-district-7',
  source: 'web_page',
  sourceId: 'toplist',
  trigger: 'cli',
  dryRun: true,
  maxPages: 50,
  maxLlmTokens: 0,
  deadlineAt: new Date(Date.now() + 3_600_000),
})
const page = new TextEncoder().encode(
  '<html><body><h1>Pitch list</h1><p>Call 0912 345 678 or write to owner@example.com</p>' +
    '<p>Pitch desk: 0987 111 222</p></body></html>',
)
const blob = await pgContentStore(db).put(page)
await saveCrawlSnapshots(db, [
  {
    key: `toplist/${blob.sha256}`,
    runId: crawlRun.id,
    source: 'web_page',
    sourceRef: 'https://toplist.vn/pitches',
    url: 'https://toplist.vn/pitches',
    kind: 'html',
    contentType: 'text/html; charset=utf-8',
    byteSize: blob.byteSize,
    sha256: blob.sha256,
    httpStatus: 200,
    fetchedAt: new Date().toISOString(),
    publishedAt: null,
    related: [],
  },
])
const blockedRun = await createCrawlRun(db, {
  areaId: 'ha-noi',
  source: 'web_page',
  sourceId: 'web_page',
  trigger: 'schedule',
  dryRun: false,
  maxPages: 50,
  maxLlmTokens: 0,
  deadlineAt: new Date(Date.now() + 3_600_000),
})
await (
  db as unknown as { $client: { query(q: string, p: unknown[]): Promise<unknown> } }
).$client.query(
  `update crawl_runs set status = 'failed', stop_reason = 'robots_disallowed', finished_at = now(),
     reasons = '{"robots_disallowed": 3}' where id = $1`,
  [blockedRun.id],
)
await reportServiceEnv(db, 'api', { DATABASE_URL: 'set', CLERK_SECRET_KEY: '' })

// Crawl-only verification (ADR 0045): one venue seen by two independent sources (verdicts on
// the recompute; its listed number stays visible in the snapshot viewer) and one pending prior
// change for the accuracy screen.
const venueActor = { kind: 'service' as const, id: 'e2e-seed' }
const seen = new Date()
const obs = (source: 'osm' | 'directory_site', sourceRef: string) => ({
  source,
  sourceRef,
  observedAt: seen.toISOString(),
  fetchedAt: seen.toISOString(),
  evidenceKey: null,
  extractor: 'e2e',
  extractorConfidence: 0.9,
})
const venue = await ingestCandidate(
  db,
  venueActor,
  {
    source: 'osm',
    sourceRef: 'way/42',
    fetchedAt: seen.toISOString(),
    observations: [
      { ...obs('osm', 'way/42'), field: 'name', value: 'Pitch Forty-Two' },
      {
        ...obs('osm', 'way/42'),
        field: 'location',
        value: { lat: 21.03, lng: 105.85, accuracyM: 10 },
      },
      { ...obs('osm', 'way/42'), field: 'phone', value: '+84987111222' },
    ],
  },
  { now: seen },
)
await recordVenueObservations(
  db,
  venueActor,
  venue.venueId!,
  [
    {
      ...obs('directory_site', 'https://dir.example.vn/42'),
      field: 'name',
      value: 'Pitch Forty-Two',
    },
    {
      ...obs('directory_site', 'https://dir.example.vn/42'),
      field: 'phone',
      value: '+84987111222',
    },
  ],
  { now: seen },
)
await recomputeVenueTruth(db, venueActor, { now: seen })
const dirPrior = priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'directory_site', 'phone')
await withVenueWriter(db, venueActor, (tx) =>
  recordPriorProposals(
    tx,
    [
      {
        sourceKind: 'directory_site',
        field: 'phone',
        currentPrior: dirPrior,
        proposedPrior: dirPrior - 0.05,
        precision: 0.52,
        samples: 41,
      },
    ],
    { periodStart: '2026-12-07', methodVersion: 'loo-v1', now: seen },
  ),
)

const check = await resolveClubContext(db, { userId: ids[0]! })
if (check.ctx?.clubId !== clubId) throw new Error('seed: member has no active club')
// Flush PGlite to disk before the web server opens the same directory.
await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
console.log(`e2e seed: club ${clubId}, past match ${past.id}`)
