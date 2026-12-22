/**
 * Builds a fresh PGlite database for e2e runs: real migrations + a small club.
 * Run by playwright.config.ts before `next start`. Never used against Postgres.
 */
import { rm } from 'node:fs/promises'
import {
  acceptMatchPost,
  addMemberByEmail,
  assignPenalty,
  cancelGame,
  cancelMatch,
  confirmMatchResult,
  getClubMatch,
  grantStaff,
  pgContentStore,
  reportServiceEnv,
  createClub,
  createEvent,
  createGame,
  createMatchPost,
  createMonthlyFund,
  createSeason,
  getMySchedule,
  ingestCandidate,
  joinGame,
  markAllAttendance,
  openMatchPost,
  priorOf,
  DEFAULT_VENUE_TRUTH_CONFIG,
  recomputeVenueTruth,
  recordPriorProposals,
  recordVenueObservations,
  refreshCoverage,
  reportMatchResult,
  runGameSweep,
  searchOpenFeed,
  setMyMatchAttendance,
  setOrganiserNote,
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
import { OpenFeedQuery, type GameInput, type MatchPostInput } from '@scm/contract'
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
    // Another sport than football, for the coverage by sport (ADR 0058).
    {
      ...obs('directory_site', 'https://dir.example.vn/42'),
      field: 'sport',
      value: { sport: 'badminton', attr: 'courts', value: 6 },
    },
  ],
  { now: seen },
)
await recomputeVenueTruth(db, venueActor, { now: seen })
await refreshCoverage(db, {
  classifier: {
    provinceOf: () => ({ provinceId: 'ha-noi', basis: 'location' }),
    labelOf: (source) => source,
  },
  now: seen,
})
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

// Host reliability and the viewer's schedule (ADR 0057). Everything goes through the real flows:
// history is played in the past, so the counts are earned and not written.
const HOUR = 3_600_000
const nowMs = Date.now()
const hoursFrom = (h: number) => new Date(nowMs + h * HOUR)
/** An evening start in Vietnam (19:00), `days` local days from today. */
const evening = (days: number) => {
  const local = new Date(nowMs + 7 * HOUR + days * 24 * HOUR)
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 12, 0, 0),
  )
}
const person = async (key: string, name: string) =>
  (await upsertUserFromIdentity(db, { clerkId: `e2e_${key}`, email: `${key}@e2e.test`, name })).id
const rivalClub = async (key: string, name: string) => {
  const userId = await person(key, `${name} Captain`)
  const c = await createClub(db, { userId }, { name, sport: 'football' })
  return { clubId: c.clubId, userId, role: 'admin' as const }
}
type Captain = Awaited<ReturnType<typeof rivalClub>>

const matchAt = (start: Date, over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueName: 'Hoa Lu Pitch',
  venueAddress: '2 Dinh Tien Hoang, Q.1, TP.HCM',
  venueLocation: { lat: 10.7876, lng: 106.7032 },
  startsAt: start.toISOString(),
  endsAt: new Date(start.getTime() + 2 * HOUR).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 0,
  visibility: 'public',
  ...over,
})
async function hostMatch(host: Captain, input: MatchPostInput, when: Date, guest?: Captain) {
  const post = await createMatchPost(db, host, input, when)
  await openMatchPost(db, host, post.id, when)
  if (guest) await acceptMatchPost(db, guest, post.shareToken, when)
  return post.id
}
async function playedMatch(host: Captain, guest: Captain, daysAgo: number) {
  const start = hoursFrom(-24 * daysAgo)
  const id = await hostMatch(host, matchAt(start), new Date(start.getTime() - 72 * HOUR), guest)
  const after = new Date(start.getTime() + 3 * HOUR)
  const result = { outcome: 'played' as const, hostScore: 2, guestScore: 1 }
  await reportMatchResult(db, host, id, result, after)
  await confirmMatchResult(db, guest, id, after)
}

const tanDinh = await rivalClub('tan_dinh', 'Tan Dinh United') // never cancelled
const baDinh = await rivalClub('ba_dinh', 'Ba Dinh Veterans') // 4 of 5 kept: 80%
const newClub = await rivalClub('phu_my', 'Phu My Newcomers') // new
for (const d of [40, 33, 26]) await playedMatch(tanDinh, baDinh, d)
for (const d of [41, 34, 27, 20]) await playedMatch(baDinh, tanDinh, d)
{
  const start = hoursFrom(-24 * 13)
  const id = await hostMatch(baDinh, matchAt(start), new Date(start.getTime() - 72 * HOUR), tanDinh)
  await cancelMatch(db, baDinh, id, new Date(start.getTime() - 5 * HOUR))
}
for (const host of [tanDinh, baDinh, newClub]) {
  await hostMatch(host, matchAt(evening(6)), hoursFrom(0))
}

const gameAt = (start: Date, over: Partial<GameInput> = {}): GameInput => ({
  sport: 'badminton',
  format: 'open_session',
  venueName: 'Phu Nhuan Hall',
  venueAddress: '3 Hoang Minh Giam, Quan Phu Nhuan, TP.HCM',
  venueLocation: { lat: 10.8011, lng: 106.6787 },
  startsAt: start.toISOString(),
  endsAt: new Date(start.getTime() + 2 * HOUR).toISOString(),
  capacity: 6,
  organiserPlays: true,
  ...over,
})
const lan = { userId: await person('lan', 'Lan Organiser') } // never cancelled
const minh = { userId: await person('minh', 'Minh Organiser') } // 3 of 4 kept: 75%
const newHost = { userId: await person('hoa', 'Hoa Newcomer') } // new
const regular = { userId: ids[2]! }
async function pastGame(host: { userId: string }, daysAgo: number, cancelled = false) {
  const start = hoursFrom(-24 * daysAgo)
  const opened = new Date(start.getTime() - 72 * HOUR)
  const game = await createGame(db, host, gameAt(start), opened)
  await joinGame(db, regular, game.id, {}, opened)
  if (cancelled) await cancelGame(db, host, game.id, {}, new Date(start.getTime() - 3 * HOUR))
}
for (const d of [23, 16, 9]) {
  await pastGame(lan, d)
  await pastGame(minh, d)
}
await pastGame(minh, 5, true)
await runGameSweep(db, { now: hoursFrom(0) })
await createGame(db, newHost, gameAt(evening(4)), hoursFrom(0))

// The club admin's next seven days: a game they joined, a confirmed match, a cancelled one.
const joinedGame = await createGame(db, lan, gameAt(evening(2)), hoursFrom(0))
await joinGame(db, { userId: admin.id }, joinedGame.id, {}, hoursFrom(0))
const unlisted = { visibility: 'unlisted' as const }
const upcomingId = await hostMatch(tanDinh, matchAt(evening(4), unlisted), hoursFrom(0), ctx)
const offId = await hostMatch(ctx, matchAt(evening(5), unlisted), hoursFrom(0), baDinh)
await cancelMatch(db, baDinh, offId, hoursFrom(0))
await createGame(db, minh, gameAt(evening(3), { sport: 'football' }), hoursFrom(0))

const schedule = await getMySchedule(db, { userId: admin.id }, {}, hoursFrom(0))
const statuses = schedule.items.map((i) => i.status).join()
if (statuses !== 'joined,confirmed,cancelled') throw new Error(`seed: schedule is ${statuses}`)
const feed = await searchOpenFeed(db, null, OpenFeedQuery.parse({}), { now: hoursFrom(0) })
const kinds = (kind: 'match' | 'game') =>
  feed.items
    .flatMap((i) => (i.kind !== kind ? [] : [i.kind === 'match' ? i.match.post : i.game.game]))
    .map((x) => x.hostReliability.kind)
for (const kind of ['match', 'game'] as const) {
  if (new Set(kinds(kind)).size !== 3) throw new Error(`seed: ${kind} hosts are ${kinds(kind)}`)
}

// Attendance on the confirmed match above (ADR 0056): 6 of FC Ben Nghe's 7 members are going, the
// club admin (e2e_admin) has not answered yet, and the host captain left a note for both teams.
for (const [name, email] of [
  ['Hoang Giang', 'giang@e2e.test'],
  ['Bui Hai', 'hai@e2e.test'],
] as const) {
  const { userId } = await addMemberByEmail(db, ctx, { name, email, position: 'Defender' })
  ids.push(userId)
}
const { userId: hostPlayer } = await addMemberByEmail(db, tanDinh, {
  name: 'Do Long',
  email: 'long@tandinh.e2e.test',
  position: 'Midfielder',
})
await setOrganiserNote(db, tanDinh, upcomingId, {
  text: 'Wear white. Pay your share of the pitch at the venue.',
})
const going = { state: 'going' as const }
for (const userId of ids) {
  await setMyMatchAttendance(db, { clubId, userId, role: 'member' }, upcomingId, going)
}
await setMyMatchAttendance(
  db,
  { clubId: tanDinh.clubId, userId: hostPlayer, role: 'member' },
  upcomingId,
  going,
)
const seeded = await getClubMatch(db, ctx, upcomingId)
if (seeded.attendance?.guest.going !== 6 || !seeded.viewerTodo.needsAttendance) {
  throw new Error('seed: the upcoming match should have 6 of 7 going and the admin pending')
}

const check = await resolveClubContext(db, { userId: ids[0]! })
if (check.ctx?.clubId !== clubId) throw new Error('seed: member has no active club')
// Flush PGlite to disk before the web server opens the same directory.
await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
console.log(`e2e seed: club ${clubId}, past match ${past.id}`)
