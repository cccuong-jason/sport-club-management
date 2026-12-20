/**
 * Builds a fresh PGlite database for e2e runs: real migrations + a small club.
 * Run by playwright.config.ts before `next start`. Never used against Postgres.
 */
import { rm } from 'node:fs/promises'
import { PLAYER_CARD_TERMS_VERSION } from '@scm/contract'
import {
  acceptMatchPost,
  addMemberByEmail,
  answerOpponentRoster,
  createMatchPost,
  getMatchPlayerRatings,
  openMatchPost,
  ratePlayer,
  refreshVenueSearch,
  reportMatchResult,
  runPlayerStatsRefresh,
  setPaymentAccount,
  submitMatchRoster,
  upsertPlayerProfile,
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

// ---------------------------------------------------------------------------
// Player shell (ADR 0051): a second club, one played match with confirmed rosters (so the
// player card has real numbers), one upcoming confirmed match, open games, a badminton club
// and a player without a club. Every number on the new screens comes from these flows.
const H = 3_600_000
const NOW = Date.now()
const at = (hours: number) => new Date(NOW + hours * H)
/** A whole hour in Vietnam time, `days` from today (19 = 19:00 local). */
const kickoff = (days: number, localHour: number) => {
  const d = new Date(NOW + days * 24 * H)
  d.setUTCHours(localHour - 7, 0, 0, 0)
  return d
}

const rivalAdmin = await upsertUserFromIdentity(db, {
  clerkId: 'e2e_rival',
  email: 'rival@e2e.test',
  name: 'Hoang Rival',
})
const rival = await createClub(
  db,
  { userId: rivalAdmin.id },
  { name: 'FC Thao Dien', sport: 'football' },
)
const rivalCtx = { clubId: rival.clubId, userId: rivalAdmin.id, role: 'admin' as const }
const rivalIds: string[] = [rivalAdmin.id]
for (const [name, email] of [
  ['Hoang Long', 'long@e2e.test'],
  ['Dang Minh', 'minh@e2e.test'],
  ['Bui Quang', 'quang@e2e.test'],
  ['Ngo Tuan', 'tuan@e2e.test'],
] as const) {
  rivalIds.push(
    (await addMemberByEmail(db, rivalCtx, { name, email, position: 'Defender' })).userId,
  )
}
const account = (n: string, name: string) => ({
  bankBin: '970436',
  accountNumber: n,
  accountName: name,
})
await setPaymentAccount(db, ctx, account('0011001234567', 'TRAN MANAGER'))
await setPaymentAccount(db, rivalCtx, account('0011007654321', 'HOANG RIVAL'))

// The player card exists before the match, so the stats refresh builds it.
await upsertPlayerProfile(
  db,
  { userId: admin.id },
  {
    displayName: 'Tran Manager',
    positions: ['MID', 'FWD'],
    homeProvince: 'ho-chi-minh-city',
    acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
  },
  at(-400),
)

// Played 10 days ago: FC Ben Nghe hosts FC Thao Dien, 3-1, both results and rosters confirmed.
const playedStart = kickoff(-10, 19)
const played = await createMatchPost(
  db,
  ctx,
  {
    venueName: 'Chao Lua pitch',
    startsAt: playedStart.toISOString(),
    endsAt: new Date(playedStart.getTime() + 1.5 * H).toISOString(),
    pitchType: 'five_a_side',
    levelMin: 1,
    levelMax: 5,
    feeSplit: 'split_even',
    pitchFee: 500_000,
    depositAmount: 0,
  },
  new Date(playedStart.getTime() - 100 * H),
)
const after = (hours: number) => new Date(playedStart.getTime() + hours * H)
await openMatchPost(db, ctx, played.id, after(-100))
await acceptMatchPost(db, rivalCtx, played.shareToken, after(-99))
const score = { outcome: 'played' as const, hostScore: 3, guestScore: 1 }
await reportMatchResult(db, ctx, played.id, score, after(2))
await reportMatchResult(db, rivalCtx, played.id, score, after(2.5))
const roster = (userIds: string[]) => ({
  entries: userIds.map((userId) => ({ userId, attendance: 'played' as const })),
})
await submitMatchRoster(db, ctx, played.id, roster([admin.id, ...ids]), after(3))
await submitMatchRoster(db, rivalCtx, played.id, roster(rivalIds), after(3))
await answerOpponentRoster(db, rivalCtx, played.id, { action: 'confirm', version: 1 }, after(3))
await answerOpponentRoster(db, ctx, played.id, { action: 'confirm', version: 1 }, after(3))
// Three opponents rate the admin (enough for the owner to see averages; one team is not
// enough to make anything a public strength).
for (const [i, scores] of [
  [1, { passing: 4, stamina: 5 }],
  [2, { passing: 4, stamina: 4, pace: 3 }],
  [3, { passing: 5, stamina: 4 }],
] as const) {
  const raterCtx = { clubId: rival.clubId, userId: rivalIds[i]!, role: 'member' as const }
  // Only players with a card can rate.
  await upsertPlayerProfile(
    db,
    { userId: raterCtx.userId },
    {
      displayName: `Rival ${i}`,
      positions: ['DEF'],
      acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
    },
    at(-400),
  )
  const view = await getMatchPlayerRatings(db, raterCtx, played.id, after(4))
  const target = view.rateable.find((p) => p.displayName === 'Tran Manager')
  if (target) await ratePlayer(db, raterCtx, played.id, target.entryId, scores, after(4))
}
await runPlayerStatsRefresh(db, new Date())

// Upcoming: FC Thao Dien hosts FC Ben Nghe in 5 days (confirmed, no deposit).
const nextStart = kickoff(5, 19)
const upcoming = await createMatchPost(db, rivalCtx, {
  venueName: 'Hoa Lu pitch',
  startsAt: nextStart.toISOString(),
  endsAt: new Date(nextStart.getTime() + 1.5 * H).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 2,
  levelMax: 4,
  feeSplit: 'split_even',
  pitchFee: 800_000,
  depositAmount: 0,
})
await openMatchPost(db, rivalCtx, upcoming.id)
await acceptMatchPost(db, ctx, upcoming.shareToken)

// Open games other teams can take: one at a free-text venue, one at the crawled venue above
// (trust badge, position for the venue link) and one with no fee, deposit or level limit.
const openGames = [
  {
    days: 3,
    hour: 18,
    pitchType: 'seven_a_side',
    venueName: 'Thao Dien sports park',
    venueAddress: 'Thao Dien, Ho Chi Minh City',
    fee: 900_000,
    deposit: 200_000,
    levels: [1, 3],
  },
  {
    days: 9,
    hour: 20,
    pitchType: 'five_a_side',
    venueName: 'Pitch Forty-Two',
    venueAddress: 'Ba Dinh, Hanoi',
    venueId: venue.venueId!,
    venueLocation: { lat: 21.03, lng: 105.85 },
    fee: 400_000,
    deposit: 0,
    levels: [1, 3],
  },
  {
    days: 12,
    hour: 7,
    pitchType: 'eleven_a_side',
    venueName: 'Riverside field',
    fee: undefined,
    deposit: 0,
    levels: [1, 5],
  },
] as const
for (const g of openGames) {
  const start = kickoff(g.days, g.hour)
  const post = await createMatchPost(db, rivalCtx, {
    venueName: g.venueName,
    venueAddress: 'venueAddress' in g ? g.venueAddress : undefined,
    venueId: 'venueId' in g ? g.venueId : undefined,
    venueLocation: 'venueLocation' in g ? g.venueLocation : undefined,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 1.5 * H).toISOString(),
    pitchType: g.pitchType,
    levelMin: g.levels[0],
    levelMax: g.levels[1],
    feeSplit: 'split_even',
    pitchFee: g.fee,
    depositAmount: g.deposit,
    visibility: 'public',
  })
  await openMatchPost(db, rivalCtx, post.id)
}

// A badminton club the admin also plays for (a second sport family on My teams).
const smashAdmin = await upsertUserFromIdentity(db, {
  clerkId: 'e2e_smash',
  email: 'smash@e2e.test',
  name: 'Ly Smash',
})
const smash = await createClub(
  db,
  { userId: smashAdmin.id },
  { name: 'Saigon Smash', sport: 'badminton' },
)
await addMemberByEmail(
  db,
  { clubId: smash.clubId, userId: smashAdmin.id, role: 'admin' },
  { name: 'Tran Manager', email: 'admin@e2e.test', position: null },
)

// A player with no club: Home, Games and Profile must work without one.
await upsertUserFromIdentity(db, {
  clerkId: 'e2e_player',
  email: 'free@e2e.test',
  name: 'Mai Free Agent',
})

// One fresh player per e2e project, to create a player card from the web.
for (const project of ['mobile-390', 'desktop-1440']) {
  await upsertUserFromIdentity(db, {
    clerkId: `e2e_card_${project}`,
    email: `card-${project}@e2e.test`,
    name: 'Kim New Card',
  })
}

// The venue search read model (Venues page).
await refreshVenueSearch(db, venueActor, { all: true })

const check = await resolveClubContext(db, { userId: ids[0]! })
if (check.ctx?.clubId !== clubId) throw new Error('seed: member has no active club')
// Flush PGlite to disk before the web server opens the same directory.
await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
console.log(`e2e seed: club ${clubId}, past match ${past.id}`)
