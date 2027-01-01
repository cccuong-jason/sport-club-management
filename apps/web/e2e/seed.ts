/**
 * Builds a fresh PGlite database for e2e runs: real migrations + a small club.
 * Run by playwright.config.ts before `next start`. Never used against Postgres.
 */
import { rm } from 'node:fs/promises'
import {
  acceptGamePlace,
  acceptMatchPost,
  addMemberByEmail,
  answerOpponentRoster,
  setDiscoveryProfile,
  assignPenalty,
  cancelGame,
  cancelMatch,
  confirmMatchResult,
  createClub,
  createEvent,
  createGame,
  createMatchPost,
  createMonthlyFund,
  createSeason,
  DEFAULT_VENUE_TRUTH_CONFIG,
  getClubMatch,
  getMatchStrengths,
  getMySchedule,
  grantStaff,
  ingestCandidate,
  joinGame,
  leaveGame,
  lockGameLineup,
  markAllAttendance,
  openMatchPost,
  pgContentStore,
  priorOf,
  pickMatchStrengths,
  recomputeVenueTruth,
  recordPriorProposals,
  recordVenueObservations,
  refreshCoverage,
  refreshVenueSearch,
  reportMatchResult,
  reportServiceEnv,
  resolveClubContext,
  runGameSweep,
  runPlayerStatsRefresh,
  PLAYER_CARD_RULES,
  searchOpenFeed,
  setGamePlacePaid,
  setMyMatchAttendance,
  setOrganiserNote,
  setOrganiserPaymentAccount,
  setPaymentAccount,
  replaceMapAreas,
  submitMatchRoster,
  upsertPlayerProfile,
  upsertUserFromIdentity,
  withVenueWriter,
} from '@scm/core'
import {
  createCrawlRun,
  saveCrawlSnapshots,
  syncCrawlAreas,
  syncCrawlSources,
  type CrawlSourceDefinition,
} from '@scm/core/crawler'
import {
  OpenFeedQuery,
  PLAYER_CARD_TERMS_VERSION,
  type GameInput,
  type MatchPostInput,
} from '@scm/contract'
import { AREAS } from './areas'
import { ALMOST_IN_HOURS, GAME_TIMES, TRAINING_IN_DAYS, inHours, vnDay, vnHour } from './seed-times'
import { seedWards } from './wards'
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
  date: vnDay(Date.now(), TRAINING_IN_DAYS),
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
const evening = (days: number) => vnHour(nowMs, days, 19)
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
const joinedGame = await createGame(
  db,
  lan,
  gameAt(evening(2), { amenities: ['parking', 'water'] }),
  hoursFrom(0),
)
await joinGame(db, { userId: admin.id }, joinedGame.id, {}, hoursFrom(0))
const unlisted = { visibility: 'unlisted' as const }
const upcomingId = await hostMatch(tanDinh, matchAt(evening(4), unlisted), hoursFrom(0), ctx)
const offId = await hostMatch(ctx, matchAt(evening(5), unlisted), hoursFrom(0), baDinh)
await cancelMatch(db, baDinh, offId, hoursFrom(0))
await createGame(db, minh, gameAt(evening(3), { sport: 'football' }), hoursFrom(0))
// The last day a visitor can pick, with one game of its own.
await createGame(db, minh, gameAt(evening(30), { venueName: 'Far Day Court' }), hoursFrom(0))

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

// ---------------------------------------------------------------------------
// Player shell (ADR 0051): a second club, one played match with confirmed rosters (so the
// player card has real numbers), one upcoming confirmed match, open games, a badminton club
// and a player without a club. Every number on the new screens comes from these flows.
const H = 3_600_000
const NOW = Date.now()
const at = (hours: number) => new Date(NOW + hours * H)
/** A whole hour in Vietnam time, `days` from today (19 = 19:00 local). */
const kickoff = (days: number, localHour: number) => vnHour(NOW, days, localHour)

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
  ['Dang Minh', 'dang.minh@e2e.test'],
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
// Three opponents choose strengths of the admin: enough for numbers on the card (ADR 0076).
for (const [i, skills] of [
  [1, ['passing', 'stamina']],
  [2, ['passing', 'pace']],
  [3, ['passing']],
] as const) {
  const raterCtx = { clubId: rival.clubId, userId: rivalIds[i]!, role: 'member' as const }
  // Only players with a card can choose.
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
  const view = await getMatchStrengths(db, raterCtx, played.id, after(4))
  const target = view.people.find((p) => p.displayName === 'Tran Manager')
  if (!target) throw new Error('Nobody to choose strengths for')
  await pickMatchStrengths(db, raterCtx, played.id, target.id, { skills: [...skills] }, after(4))
}
// The seed's opponents have played once; choices count from the second match on.
await runPlayerStatsRefresh(db, new Date(), {
  rules: {
    ...PLAYER_CARD_RULES,
    strengths: { ...PLAYER_CARD_RULES.strengths, raterMinPlayed: 1 },
  },
})

// Later: FC Thao Dien hosts FC Ben Nghe in 9 days (confirmed, no deposit), after the match with
// attendance above.
const nextStart = kickoff(9, 19)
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

// Cancelled: FC Thao Dien called off tomorrow's match with FC Ben Nghe (My games
// shows it struck through, without a countdown).
const offStart = kickoff(1, 18)
const calledOff = await createMatchPost(db, rivalCtx, {
  venueName: 'Ky Hoa pitch',
  startsAt: offStart.toISOString(),
  endsAt: new Date(offStart.getTime() + 1.5 * H).toISOString(),
  pitchType: 'five_a_side',
  levelMin: 2,
  levelMax: 4,
  feeSplit: 'split_even',
  pitchFee: 450_000,
  depositAmount: 0,
})
await openMatchPost(db, rivalCtx, calledOff.id)
await acceptMatchPost(db, ctx, calledOff.shareToken)
await cancelMatch(db, rivalCtx, calledOff.id)

// A second crawled venue in Ho Chi Minh City, seen by two sources (a trust badge there too).
const park = await ingestCandidate(
  db,
  venueActor,
  {
    source: 'osm',
    sourceRef: 'way/77',
    fetchedAt: seen.toISOString(),
    observations: [
      { ...obs('osm', 'way/77'), field: 'name', value: 'Phu Tho sports hall' },
      {
        ...obs('osm', 'way/77'),
        field: 'location',
        value: { lat: 10.765, lng: 106.659, accuracyM: 10 },
      },
    ],
  },
  { now: seen },
)
await recordVenueObservations(
  db,
  venueActor,
  park.venueId!,
  [
    {
      ...obs('directory_site', 'https://dir.example.vn/77'),
      field: 'name',
      value: 'Phu Tho sports hall',
    },
  ],
  { now: seen },
)
await recomputeVenueTruth(db, venueActor, { now: seen })

// Open games other teams posted (ADR 0052: club against club, any sport). Spread over both
// cities, eight sports, kick-offs from hours to weeks away, verified and free-text venues, with
// and without a deposit, every level range, and sparse rows (no fee, no address, no limits).
// Each host is its own club with its own admin, as in real life.
type Host = { key: string; name: string; sport: Parameters<typeof createClub>[2]['sport'] }
const HOSTS: Host[] = [
  { key: 'spikers', name: 'Q3 Spikers', sport: 'volleyball' },
  { key: 'hoops', name: 'Binh Thanh Hoops', sport: 'basketball' },
  { key: 'shuttlers', name: 'Phu Nhuan Shuttlers', sport: 'badminton' },
  { key: 'pickle', name: 'Thao Dien Pickle', sport: 'pickleball' },
  { key: 'govap', name: 'Go Vap Futsal', sport: 'futsal' },
  { key: 'sgtennis', name: 'Saigon Tennis Club', sport: 'tennis' },
  { key: 'badinh', name: 'Ba Dinh Veterans', sport: 'football' },
  { key: 'caugiay', name: 'Cau Giay Futsal', sport: 'futsal' },
  { key: 'longbien', name: 'Long Bien Hoops', sport: 'basketball' },
  { key: 'tayho', name: 'Tay Ho Tennis', sport: 'tennis' },
  { key: 'dongda', name: 'Dong Da Paddlers', sport: 'other' },
]
const hostCtx: Record<string, ClubContextLike> = { rival: rivalCtx }
type ClubContextLike = { clubId: string; userId: string; role: 'admin' }
for (const h of HOSTS) {
  const user = await upsertUserFromIdentity(db, {
    clerkId: `e2e_host_${h.key}`,
    email: `host-${h.key}@e2e.test`,
    name: `${h.name} admin`,
  })
  const club = await createClub(db, { userId: user.id }, { name: h.name, sport: h.sport })
  hostCtx[h.key] = { clubId: club.clubId, userId: user.id, role: 'admin' }
  const n = String(HOSTS.indexOf(h) + 10).padStart(2, '0')
  await setPaymentAccount(db, hostCtx[h.key]!, account(`00110099000${n}`, 'E2E HOST'))
}

const HCMC = { lat: 10.776, lng: 106.7 }
const HANOI = { lat: 21.028, lng: 105.834 }
const near = (c: { lat: number; lng: number }, dLat: number, dLng: number) => ({
  lat: Number((c.lat + dLat).toFixed(4)),
  lng: Number((c.lng + dLng).toFixed(4)),
})
type Game = {
  host: string
  sport?: string
  pitchType?: 'five_a_side' | 'seven_a_side' | 'eleven_a_side' | 'futsal'
  /** Hours from now (posts close 3 hours before kick-off), or a day and a local hour. */
  inHours?: number
  day?: [number, number]
  hours?: number
  venueName: string
  venueAddress?: string
  venueId?: string
  venueLocation?: { lat: number; lng: number }
  fee?: number
  split?: 'split_even' | 'host_pays' | 'guest_pays'
  deposit: number
  levels: [number, number]
  genderMix?: 'men' | 'women' | 'mixed'
  amenities?: ('roof' | 'parking' | 'shower' | 'bibs' | 'water')[]
  /** How long ago it was posted (hours); within a day it reads as new. */
  postedHoursAgo: number
}
const GAMES: Game[] = [
  // The first three keep the names earlier specs look for.
  {
    host: 'rival',
    pitchType: 'seven_a_side',
    day: [3, 18],
    venueName: 'Thao Dien sports park',
    venueAddress: 'Thao Dien, Ho Chi Minh City',
    fee: 900_000,
    deposit: 200_000,
    levels: [1, 3],
    amenities: ['parking', 'bibs'],
    postedHoursAgo: 50,
  },
  {
    host: 'rival',
    pitchType: 'five_a_side',
    day: [9, 20],
    venueName: 'Pitch Forty-Two',
    venueAddress: 'Ba Dinh, Hanoi',
    venueId: venue.venueId!,
    venueLocation: { lat: 21.03, lng: 105.85 },
    fee: 400_000,
    deposit: 0,
    levels: [1, 3],
    postedHoursAgo: 30,
  },
  {
    host: 'rival',
    pitchType: 'eleven_a_side',
    day: [12, 7],
    venueName: 'Riverside field',
    deposit: 0,
    levels: [1, 5],
    postedHoursAgo: 120,
  },
  // Ho Chi Minh City
  {
    host: 'govap',
    sport: 'futsal',
    pitchType: 'futsal',
    inHours: 6.5,
    venueName: 'Go Vap indoor court',
    venueAddress: 'Go Vap, Ho Chi Minh City',
    venueLocation: near(HCMC, 0.06, -0.02),
    fee: 500_000,
    deposit: 100_000,
    levels: [2, 3],
    genderMix: 'men',
    amenities: ['roof', 'water'],
    postedHoursAgo: 5,
  },
  {
    host: 'spikers',
    sport: 'volleyball',
    day: [1, 20],
    venueName: 'District 3 sports hall',
    venueAddress: 'Vo Van Tan, District 3',
    venueLocation: near(HCMC, 0.0, -0.01),
    fee: 300_000,
    split: 'host_pays',
    deposit: 0,
    levels: [1, 2],
    genderMix: 'women',
    amenities: ['roof'],
    postedHoursAgo: 8,
  },
  {
    host: 'hoops',
    sport: 'basketball',
    day: [1, 18],
    venueName: 'Phu Tho sports hall',
    venueId: park.venueId!,
    venueLocation: { lat: 10.765, lng: 106.659 },
    fee: 600_000,
    deposit: 200_000,
    levels: [3, 4],
    genderMix: 'mixed',
    amenities: ['roof', 'parking', 'shower'],
    postedHoursAgo: 70,
  },
  {
    host: 'shuttlers',
    sport: 'badminton',
    day: [1, 19],
    venueName: 'Phu Nhuan badminton hall',
    venueAddress: 'Phan Xich Long, Phu Nhuan',
    venueLocation: near(HCMC, 0.02, -0.01),
    fee: 240_000,
    deposit: 0,
    levels: [2, 4],
    genderMix: 'mixed',
    amenities: ['roof', 'water'],
    postedHoursAgo: 20,
  },
  {
    host: 'pickle',
    sport: 'pickleball',
    day: [2, 7],
    venueName: 'Thao Dien pickleball courts',
    venueAddress: 'Thao Dien, Thu Duc',
    venueLocation: near(HCMC, 0.027, 0.033),
    fee: 320_000,
    deposit: 0,
    levels: [1, 2],
    amenities: ['parking'],
    postedHoursAgo: 2,
  },
  {
    host: 'rival',
    pitchType: 'five_a_side',
    day: [2, 19],
    venueName: 'Ky Hoa pitch',
    venueAddress: 'District 10, Ho Chi Minh City',
    venueLocation: near(HCMC, -0.006, -0.03),
    fee: 450_000,
    deposit: 100_000,
    levels: [4, 5],
    genderMix: 'men',
    amenities: ['bibs', 'water'],
    postedHoursAgo: 40,
  },
  {
    host: 'sgtennis',
    sport: 'tennis',
    day: [4, 6],
    venueName: 'Lan Anh tennis courts',
    venueAddress: 'District 10, Ho Chi Minh City',
    venueLocation: near(HCMC, 0.0, -0.03),
    fee: 400_000,
    split: 'guest_pays',
    deposit: 0,
    levels: [3, 5],
    postedHoursAgo: 96,
  },
  {
    host: 'govap',
    sport: 'futsal',
    pitchType: 'futsal',
    day: [5, 20],
    venueName: 'Phu Tho sports hall',
    venueId: park.venueId!,
    venueLocation: { lat: 10.765, lng: 106.659 },
    fee: 550_000,
    deposit: 150_000,
    levels: [5, 5],
    amenities: ['roof', 'shower'],
    postedHoursAgo: 26,
  },
  {
    host: 'hoops',
    sport: 'basketball',
    day: [6, 17],
    venueName: 'Binh Thanh outdoor court',
    venueLocation: near(HCMC, 0.03, 0.01),
    deposit: 0,
    levels: [1, 5],
    postedHoursAgo: 150,
  },
  {
    host: 'rival',
    pitchType: 'seven_a_side',
    day: [7, 19],
    venueName: 'Tan Binh stadium pitch',
    venueAddress: 'Tan Binh, Ho Chi Minh City',
    venueLocation: near(HCMC, 0.03, -0.04),
    fee: 1_000_000,
    deposit: 300_000,
    levels: [2, 4],
    amenities: ['parking', 'shower', 'bibs'],
    postedHoursAgo: 12,
  },
  {
    host: 'spikers',
    sport: 'volleyball',
    day: [8, 18],
    venueName: 'District 3 sports hall',
    venueAddress: 'Vo Van Tan, District 3',
    venueLocation: near(HCMC, 0.0, -0.01),
    fee: 300_000,
    deposit: 0,
    levels: [3, 4],
    genderMix: 'mixed',
    amenities: ['roof'],
    postedHoursAgo: 60,
  },
  {
    host: 'shuttlers',
    sport: 'badminton',
    day: [10, 6],
    venueName: 'Phu Nhuan badminton hall',
    venueAddress: 'Phan Xich Long, Phu Nhuan',
    venueLocation: near(HCMC, 0.02, -0.01),
    fee: 200_000,
    deposit: 50_000,
    levels: [4, 5],
    genderMix: 'men',
    postedHoursAgo: 48,
  },
  // Hanoi
  {
    host: 'caugiay',
    sport: 'futsal',
    pitchType: 'futsal',
    inHours: 5,
    venueName: 'Cau Giay indoor hall',
    venueAddress: 'Cau Giay, Hanoi',
    venueLocation: near(HANOI, 0.008, -0.034),
    fee: 450_000,
    deposit: 0,
    levels: [1, 3],
    genderMix: 'mixed',
    amenities: ['roof', 'water'],
    postedHoursAgo: 3,
  },
  {
    host: 'badinh',
    pitchType: 'eleven_a_side',
    day: [1, 16],
    venueName: 'Pitch Forty-Two',
    venueAddress: 'Ba Dinh, Hanoi',
    venueId: venue.venueId!,
    venueLocation: { lat: 21.03, lng: 105.85 },
    fee: 2_000_000,
    deposit: 500_000,
    levels: [3, 5],
    genderMix: 'men',
    amenities: ['shower', 'parking', 'bibs'],
    postedHoursAgo: 80,
  },
  {
    host: 'longbien',
    sport: 'basketball',
    day: [2, 18],
    venueName: 'Long Bien court',
    venueAddress: 'Long Bien, Hanoi',
    venueLocation: near(HANOI, 0.012, 0.056),
    fee: 400_000,
    deposit: 0,
    levels: [2, 3],
    postedHoursAgo: 22,
  },
  {
    host: 'tayho',
    sport: 'tennis',
    day: [3, 7],
    venueName: 'West Lake tennis club',
    venueAddress: 'Tay Ho, Hanoi',
    venueLocation: near(HANOI, 0.04, 0.0),
    fee: 500_000,
    deposit: 100_000,
    levels: [2, 4],
    amenities: ['parking', 'shower'],
    postedHoursAgo: 100,
  },
  {
    host: 'dongda',
    sport: 'table_tennis',
    day: [3, 19],
    venueName: 'Dong Da table tennis club',
    venueAddress: 'Dong Da, Hanoi',
    venueLocation: near(HANOI, -0.01, -0.01),
    fee: 120_000,
    deposit: 0,
    levels: [1, 4],
    genderMix: 'mixed',
    amenities: ['roof', 'water'],
    postedHoursAgo: 6,
  },
  {
    host: 'badinh',
    pitchType: 'seven_a_side',
    day: [4, 19],
    venueName: 'Hang Day stadium annex',
    venueAddress: 'Hang Day, Dong Da',
    venueLocation: near(HANOI, -0.001, -0.012),
    fee: 800_000,
    deposit: 200_000,
    levels: [4, 5],
    genderMix: 'men',
    postedHoursAgo: 28,
  },
  {
    host: 'caugiay',
    sport: 'futsal',
    pitchType: 'futsal',
    day: [6, 20],
    venueName: 'Cau Giay indoor hall',
    venueAddress: 'Cau Giay, Hanoi',
    venueLocation: near(HANOI, 0.008, -0.034),
    fee: 450_000,
    deposit: 0,
    levels: [2, 3],
    amenities: ['roof'],
    postedHoursAgo: 72,
  },
  {
    host: 'dongda',
    sport: 'table_tennis',
    day: [8, 19],
    venueName: 'Dong Da table tennis club',
    venueLocation: near(HANOI, -0.01, -0.01),
    deposit: 0,
    levels: [1, 5],
    postedHoursAgo: 200,
  },
  {
    host: 'longbien',
    sport: 'basketball',
    day: [11, 17],
    venueName: 'Long Bien court',
    venueAddress: 'Long Bien, Hanoi',
    venueLocation: near(HANOI, 0.012, 0.056),
    fee: 400_000,
    deposit: 100_000,
    levels: [4, 5],
    genderMix: 'women',
    postedHoursAgo: 15,
  },
  {
    host: 'badinh',
    pitchType: 'five_a_side',
    day: [13, 18],
    venueName: 'Thanh Xuan pitch',
    venueAddress: 'Thanh Xuan, Hanoi',
    venueLocation: near(HANOI, -0.03, -0.02),
    fee: 350_000,
    deposit: 0,
    levels: [1, 2],
    amenities: ['water'],
    postedHoursAgo: 4,
  },
]
const client = (db as unknown as { $client: PgliteClient }).$client
type PgliteClient = { query(q: string, params: unknown[]): Promise<unknown> }
for (const g of GAMES) {
  // Kick-offs fall on the half hour, as real bookings do.
  const start = g.inHours !== undefined ? inHours(NOW, g.inHours) : kickoff(g.day![0], g.day![1])
  const host = hostCtx[g.host]!
  const post = await createMatchPost(db, host, {
    sport: g.sport ?? 'football',
    pitchType: g.pitchType,
    venueName: g.venueName,
    venueAddress: g.venueAddress,
    venueId: g.venueId,
    venueLocation: g.venueLocation,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + (g.hours ?? 1.5) * H).toISOString(),
    levelMin: g.levels[0],
    levelMax: g.levels[1],
    feeSplit: g.split ?? 'split_even',
    pitchFee: g.fee,
    depositAmount: g.deposit,
    genderMix: g.genderMix,
    amenities: g.amenities ?? [],
    visibility: 'public',
  })
  await openMatchPost(db, host, post.id)
  // Posts are written "now"; the feed's "new" badge needs real ages, so date them back.
  await client.query('update match_posts set created_at = $1 where id = $2', [
    at(-g.postedHoursAgo),
    post.id,
  ])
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

// A club where nothing has happened, for the empty states (ADR 0083): one who runs it and one who does not.
const quiet = await upsertUserFromIdentity(db, {
  clerkId: 'e2e_quiet',
  email: 'quiet@e2e.test',
  name: 'Ho Quiet',
})
const quietClub = await createClub(
  db,
  { userId: quiet.id },
  { name: 'Quiet Eleven', sport: 'football' },
)
await addMemberByEmail(
  db,
  { clubId: quietClub.clubId, userId: quiet.id, role: 'admin' },
  { name: 'Do Quiet Member', email: 'quiet-member@e2e.test', position: null },
)
await upsertUserFromIdentity(db, {
  clerkId: 'e2e_quiet_member',
  email: 'quiet-member@e2e.test',
  name: 'Do Quiet Member',
})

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

// Brand-new accounts for the first questions (ADR 0064): each test changes its own.
for (const project of ['mobile-390', 'desktop-1440'])
  for (const flow of [
    'flow',
    'later',
    'carried',
    'game',
    'refused',
    'keys',
    'home',
    'device',
    'figure',
  ])
    await upsertUserFromIdentity(db, {
      clerkId: `e2e_new_${flow}_${project}`,
      email: `new-${flow}-${project}@e2e.test`,
      name: 'Pham Minh Anh',
    })

// Games individual players join (ADR 0053), one per state the screens draw: open, almost full,
// full with a waitlist, a move-up awaiting confirmation, locked, cancelled, request mode with
// pending requests, paid and unpaid places. Mai (no team) holds a place in several of them.
const pickupPerson = async (key: string, name: string) =>
  (
    await upsertUserFromIdentity(db, {
      clerkId: `e2e_${key}`,
      email: `${key}@e2e.test`,
      name,
    })
  ).id
const PICKUP = [
  'Dang Khoa',
  'Bui Lan',
  'Ho Minh',
  'Ngo Phuc',
  'Duong Quang',
  'Ta Son',
  'Lam Tuan',
  'Mac Uyen',
  'Chau Vinh',
  'Kieu Xuan',
  'Luu Yen',
  'Trinh Bao',
]
const pickup: string[] = []
for (const [i, name] of PICKUP.entries()) pickup.push(await pickupPerson(`pickup_${i}`, name))
const organiserId = await pickupPerson('organiser', 'Hoang Organiser')
const maiId = (
  await upsertUserFromIdentity(db, {
    clerkId: 'e2e_player',
    email: 'free@e2e.test',
    name: 'Mai Free Agent',
  })
).id
// One fresh player per e2e project for the join, leave and waitlist flow.
for (const project of ['mobile-390', 'desktop-1440'])
  await pickupPerson(`join_${project}`, 'Phan Joiner')
// And one per project for quick join from the card (card v5).
for (const project of ['mobile-390', 'desktop-1440'])
  await pickupPerson(`quick_${project}`, 'Vu Quick')

await setOrganiserPaymentAccount(
  db,
  { userId: organiserId },
  account('0011005550001', 'HOANG ORGANISER'),
)
const game = async (
  organiser: string,
  start: Date,
  input: Omit<Parameters<typeof createGame>[2], 'startsAt' | 'endsAt'>,
) => {
  return createGame(db, { userId: organiser }, {
    ...input,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 2 * H).toISOString(),
  } as Parameters<typeof createGame>[2])
}
const join = (userId: string, gameId: string, position?: 'gk' | 'df' | 'mf' | 'fw') =>
  joinGame(db, { userId }, gameId, position ? { position } : {})

// Open: an evening session with plenty of room (the e2e join flow uses it).
const openGame = await game(organiserId, kickoff(...GAME_TIMES.open), {
  sport: 'football',
  format: 'open_session',
  venueName: 'Tao Dan pitch 3',
  venueAddress: 'Tao Dan park, District 1',
  venueLocation: near(HCMC, 0.002, -0.004),
  capacity: 12,
  pricePerPerson: 60_000,
  levelMin: 1,
  levelMax: 4,
  genderMix: 'mixed',
  leaveCutoffHours: 12,
  organiserPlays: true,
  note: 'Bring a dark and a light shirt. We split into teams on the pitch.',
})
for (const p of pickup.slice(0, 4)) await join(p, openGame.id)

// Free and open, far from its leave cut-off: quick join from the card joins at once.
const freeGame = await game(organiserId, kickoff(...GAME_TIMES.free), {
  sport: 'football',
  format: 'open_session',
  venueName: 'Thong Nhat futsal court',
  venueAddress: 'Thong Nhat stadium, District 10',
  venueLocation: near(HCMC, -0.004, -0.012),
  capacity: 10,
  pricePerPerson: 0,
  levelMin: 1,
  levelMax: 5,
  leaveCutoffHours: 12,
})
for (const p of pickup.slice(0, 3)) await join(p, freeGame.id)

// Almost full: a fill-in by position kicking off in a few hours (inside the leave cut-off).
const almost = await game(organiserId, inHours(NOW, ALMOST_IN_HOURS), {
  sport: 'football',
  format: 'fill_in',
  venueName: 'Phu Tho pitch 7',
  venueAddress: 'Phu Tho, District 11',
  venueLocation: near(HCMC, -0.008, -0.03),
  capacity: 5,
  positions: [
    { position: 'gk', count: 1 },
    { position: 'df', count: 1 },
    { position: 'mf', count: 2 },
    { position: 'fw', count: 1 },
  ],
  pricePerPerson: 50_000,
  levelMin: 2,
  levelMax: 4,
  genderMix: 'men',
  leaveCutoffHours: 24,
})
await join(pickup[4]!, almost.id, 'gk')
await join(pickup[5]!, almost.id, 'df')
await join(maiId, almost.id, 'mf')

// Full with a waitlist: badminton doubles practice, organiser plays.
const full = await game(organiserId, kickoff(...GAME_TIMES.full), {
  sport: 'badminton',
  format: 'open_session',
  venueName: 'Nguyen Du badminton hall',
  venueAddress: 'Phu Nhuan, HCMC',
  venueLocation: near(HCMC, 0.02, -0.02),
  capacity: 4,
  pricePerPerson: 80_000,
  levelMin: 2,
  levelMax: 3,
  amenities: ['roof', 'water'],
  organiserPlays: true,
})
for (const p of pickup.slice(0, 5)) await join(p, full.id)

// A move-up awaiting confirmation: Mai waited, a player left, the place is offered to her.
const moveUp = await game(organiserId, kickoff(...GAME_TIMES.moveUp), {
  sport: 'pickleball',
  format: 'open_session',
  venueName: 'An Phu pickleball courts',
  venueAddress: 'An Phu, Thu Duc',
  venueLocation: near(HCMC, 0.025, 0.035),
  capacity: 4,
  pricePerPerson: 70_000,
})
for (const p of pickup.slice(6, 10)) await join(p, moveUp.id)
await join(maiId, moveUp.id)
await join(pickup[10]!, moveUp.id)
await leaveGame(db, { userId: pickup[6]! }, moveUp.id)

// Locked: the organiser closed the line-up.
const locked = await game(organiserId, kickoff(...GAME_TIMES.locked), {
  sport: 'volleyball',
  format: 'open_session',
  venueName: 'Ky Hoa volleyball court',
  venueAddress: 'District 10, HCMC',
  venueLocation: near(HCMC, -0.003, -0.016),
  capacity: 6,
  pricePerPerson: 40_000,
})
for (const p of pickup.slice(0, 5)) await join(p, locked.id)
await lockGameLineup(db, { userId: organiserId }, locked.id)

// Cancelled: Mai had a place; it stays in her history.
const cancelled = await game(organiserId, kickoff(...GAME_TIMES.cancelled), {
  sport: 'tennis',
  format: 'open_session',
  venueName: 'Ky Dong tennis courts',
  venueAddress: 'District 3, HCMC',
  venueLocation: near(HCMC, 0.006, -0.012),
  capacity: 4,
})
await join(maiId, cancelled.id)
await join(pickup[11]!, cancelled.id)
await cancelGame(db, { userId: organiserId }, cancelled.id, { note: 'Court closed for repairs' })

// Request mode: the club admin accepts each player; two are paid up, one is not, two wait.
await setOrganiserPaymentAccount(db, { userId: admin.id }, account('0011001234567', 'TRAN MANAGER'))
const request = await game(admin.id, kickoff(...GAME_TIMES.request), {
  sport: 'football',
  format: 'open_session',
  venueName: 'Le Van Tam pitch',
  venueAddress: 'Le Van Tam park, District 1',
  venueLocation: near(HCMC, 0.004, 0.002),
  capacity: 10,
  pricePerPerson: 90_000,
  joinMode: 'request',
  levelMin: 3,
  levelMax: 5,
})
const asked: string[] = []
for (const p of pickup.slice(0, 3)) asked.push((await join(p, request.id)).myPlace!.id)
await join(maiId, request.id)
await join(pickup[3]!, request.id)
for (const id of asked) await acceptGamePlace(db, { userId: admin.id }, request.id, id)
for (const id of asked.slice(0, 2))
  await setGamePlacePaid(db, { userId: admin.id }, request.id, id, true)

// Mai organises a free, unlisted volleyball game (share link only).
const unlistedGame = await game(maiId, kickoff(...GAME_TIMES.unlisted), {
  sport: 'volleyball',
  format: 'open_session',
  venueName: 'Phu Lam beach volleyball',
  venueAddress: 'District 6, HCMC',
  capacity: 8,
  visibility: 'unlisted',
  organiserPlays: true,
})
for (const p of pickup.slice(7, 9))
  await joinGame(db, { userId: p }, unlistedGame.id, { shareToken: unlistedGame.shareToken })
console.log(`e2e seed: games open ${openGame.id}, full ${full.id}, request ${request.id}`)

// The admin gave up the game they joined, so their next match is the one that waits for an answer.
await leaveGame(db, { userId: admin.id }, joinedGame.id)

// Games map (ADR 0055): the admin's club has a home area, so the map opens there, and a few
// more places so the map shows clusters in the outer districts, a pin with two sports, a pin
// that is closing soon (accept cut-off within 2 hours), and empty cities (Da Nang, Hue).
await setDiscoveryProfile(db, ctx, {
  discoverable: true,
  home: { lat: 10.7769, lng: 106.7009 },
  areaLabel: 'District 1',
  pitchTypes: ['seven_a_side'],
})
// A place with both kinds of open game: a team match and a game paid per player at the same
// pitch, so the map shows one pin with both counts (the game is sooner: the popup shows it).
const GO_VAP_PITCH = near(HCMC, 0.065, -0.045)
// One block of three places about 11 m apart (two team matches, one game): no zoom tells them
// apart, so their cluster fans out. In the map's first view (central HCMC).
const RIVERSIDE = [
  near(HCMC, -0.02, 0.03),
  near(HCMC, -0.02, 0.0301),
  near(HCMC, -0.0199, 0.03),
] as const
const MAP_GAMES: {
  host: string
  sport: string
  start: Date
  venueName: string
  at: { lat: number; lng: number }
  levels: [number, number]
  fee?: number
  pitchType?: 'five_a_side' | 'seven_a_side' | 'eleven_a_side' | 'futsal'
}[] = [
  {
    // Kick-off in 4.5 hours: the 3-hour cut-off is 1.5 hours away.
    host: 'sgtennis',
    sport: 'tennis',
    start: inHours(NOW, 4.5),
    venueName: 'District 7 tennis courts',
    at: near(HCMC, -0.045, 0.02),
    levels: [2, 4],
    fee: 300_000,
  },
  {
    host: 'hoops',
    sport: 'basketball',
    start: kickoff(2, 19),
    venueName: 'Thu Duc sports hall',
    at: near(HCMC, 0.075, 0.07),
    levels: [2, 4],
  },
  {
    host: 'shuttlers',
    sport: 'badminton',
    start: kickoff(3, 18),
    venueName: 'Thu Duc sports hall',
    at: near(HCMC, 0.075, 0.07),
    levels: [1, 3],
    fee: 200_000,
  },
  {
    host: 'govap',
    sport: 'futsal',
    start: kickoff(5, 20),
    pitchType: 'futsal',
    venueName: 'Binh Tan futsal court',
    at: near(HCMC, 0.0, -0.11),
    levels: [3, 5],
  },
  {
    host: 'badinh',
    sport: 'football',
    start: kickoff(4, 17),
    pitchType: 'seven_a_side',
    venueName: 'Ha Dong pitch',
    at: near(HANOI, -0.06, -0.06),
    levels: [2, 3],
    fee: 600_000,
  },
  {
    host: 'govap',
    sport: 'football',
    start: kickoff(6, 19),
    pitchType: 'five_a_side',
    venueName: 'Go Vap community pitch',
    at: GO_VAP_PITCH,
    levels: [2, 4],
  },
  {
    host: 'hoops',
    sport: 'basketball',
    start: kickoff(7, 18),
    venueName: 'Saigon Riverside court 1',
    at: RIVERSIDE[0],
    levels: [2, 4],
  },
  {
    host: 'sgtennis',
    sport: 'tennis',
    start: kickoff(8, 17),
    venueName: 'Saigon Riverside court 2',
    at: RIVERSIDE[1],
    levels: [1, 3],
  },
]
for (const g of MAP_GAMES) {
  const host = hostCtx[g.host]!
  const post = await createMatchPost(db, host, {
    sport: g.sport,
    pitchType: g.pitchType,
    venueName: g.venueName,
    venueLocation: g.at,
    startsAt: g.start.toISOString(),
    endsAt: new Date(g.start.getTime() + 1.5 * H).toISOString(),
    levelMin: g.levels[0],
    levelMax: g.levels[1],
    feeSplit: 'split_even',
    pitchFee: g.fee,
    depositAmount: 0,
    amenities: [],
    visibility: 'public',
  })
  await openMatchPost(db, host, post.id)
}
const both = await game(organiserId, kickoff(...GAME_TIMES.both), {
  sport: 'football',
  format: 'open_session',
  venueName: 'Go Vap community pitch',
  venueAddress: 'Go Vap, HCMC',
  venueLocation: GO_VAP_PITCH,
  capacity: 10,
  pricePerPerson: 50_000,
  levelMin: 1,
  levelMax: 4,
})
console.log(`e2e seed: game at a match pitch ${both.id}`)
await game(organiserId, kickoff(...GAME_TIMES.riverside), {
  sport: 'pickleball',
  format: 'open_session',
  venueName: 'Saigon Riverside court 3',
  venueAddress: 'Thu Thiem, HCMC',
  venueLocation: RIVERSIDE[2],
  capacity: 4,
  pricePerPerson: 70_000,
})
// A game a player joined that the organiser then locked: it stays on that player's map until
// kick-off (owner, 23 Dec 2026), and on nobody else's.
const holderId = await pickupPerson('map_holder', 'Tran Holder')
const heldLocked = await game(organiserId, kickoff(...GAME_TIMES.heldLocked), {
  sport: 'volleyball',
  format: 'open_session',
  venueName: 'Phu Nhuan volleyball court',
  venueAddress: 'Phu Nhuan, HCMC',
  venueLocation: near(HCMC, 0.045, 0.0),
  capacity: 6,
  pricePerPerson: 40_000,
})
await join(holderId, heldLocked.id)
await lockGameLineup(db, { userId: organiserId }, heldLocked.id)

// Played yesterday, both rosters confirmed: Quan Bay Lions lost 1-2. Its players have cards, so
// they can still rate a teammate; Home's band leads there (ADR 0061). One rater per e2e project.
{
  const lions = await rivalClub('lions', 'Quan Bay Lions')
  const tigers = await rivalClub('tigers', 'Quan Tam Tigers')
  const squad = [lions.userId]
  const others = [tigers.userId]
  // A roster needs a full side; these players have no card, so nobody can rate them.
  for (const [club, list] of [
    [lions, squad],
    [tigers, others],
  ] as const)
    for (let i = 0; i < 6; i++) {
      const name = `Side Player ${i + 1}`
      const email = `${club === lions ? 'lion' : 'tiger'}-${i}@e2e.test`
      list.push((await addMemberByEmail(db, club, { name, email, position: 'Defender' })).userId)
    }
  const cards = [lions.userId]
  for (const project of ['mobile-390', 'desktop-1440']) {
    const email = `rater-${project}@e2e.test`
    const name = `Rater ${project}`
    const { userId } = await addMemberByEmail(db, lions, { name, email, position: 'Midfielder' })
    await upsertUserFromIdentity(db, { clerkId: `e2e_rater_${project}`, email, name })
    squad.push(userId)
    cards.push(userId)
  }
  for (const [i, userId] of cards.entries())
    await upsertPlayerProfile(
      db,
      { userId },
      {
        displayName: i === 0 ? 'Lions Captain' : `Rater ${i}`,
        positions: ['MID'],
        acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
      },
      hoursFrom(-24 * 30),
    )
  const start = hoursFrom(-24)
  const done = new Date(start.getTime() + 3 * HOUR)
  const id = await hostMatch(tigers, matchAt(start), new Date(start.getTime() - 72 * HOUR), lions)
  const lost = { outcome: 'played' as const, hostScore: 2, guestScore: 1 }
  await reportMatchResult(db, tigers, id, lost, done)
  await confirmMatchResult(db, lions, id, done)
  await submitMatchRoster(db, tigers, id, roster(others), done)
  await submitMatchRoster(db, lions, id, roster(squad), done)
  await answerOpponentRoster(db, tigers, id, { action: 'confirm', version: 1 }, done)
  await answerOpponentRoster(db, lions, id, { action: 'confirm', version: 1 }, done)
  await runPlayerStatsRefresh(db, new Date())
}

// Areas of the map (ADR 0067): made-up squares, far simpler than the real outlines.
await replaceMapAreas(db, { version: 'e2e-1', areas: AREAS })
await seedWards(db)

// The venue search read model (Venues page).
await refreshVenueSearch(db, venueActor, { all: true })

// The bell (ADR 0086): somebody in two clubs, with news of both and of a game. One person per project: reading
// changes it. Written as rows: dispatching the seed's own events would put something into everybody's bell.
const { $client: pg } = db as unknown as {
  $client: { query(text: string, values: unknown[]): Promise<unknown> }
}
for (const project of ['mobile-390', 'desktop-1440']) {
  const reader = await upsertUserFromIdentity(db, {
    clerkId: `e2e_bell_${project}`,
    email: `bell-${project}@e2e.test`,
    name: 'Vu Bell Reader',
  })
  const clubOf = (name: string, sport: 'badminton' | 'tennis') =>
    createClub(db, { userId: reader.id }, { name, sport })
  const early = await clubOf('Early Birds', 'badminton')
  const late = await clubOf('Night Owls', 'tennis')
  const opponent = 'Saigon Smash'
  const game = { gameId: joinedGame.id, venue: 'Hall 3' }
  const startsAt = evening(2).toISOString()
  for (const [minutes, club, key, params, category, read] of [
    [4, null, 'gameStartingSoon', { ...game, startsAt }, 'reminders', false],
    [
      50,
      late.clubId,
      'matchAccepted',
      { opponent, venue: 'Hall 1', depositDue: 0 },
      'matches',
      false,
    ],
    [200, null, 'gameChanged', { ...game, time: 1, place: 0 }, 'matches', false],
    [1500, early.clubId, 'fundsReminder', { title: 'Hall', amount: 120_000 }, 'payments', true],
  ] as const)
    await pg.query(
      `insert into notifications (id, recipient_id, club_id, message_key, params, category, created_at, read_at)
       values (gen_random_uuid(), $1, $2, $3, $4, $5, now() - $6 * interval '1 minute', $7)`,
      [reader.id, club, key, JSON.stringify(params), category, minutes, read ? new Date() : null],
    )
}

const check = await resolveClubContext(db, { userId: ids[0]! })
if (check.ctx?.clubId !== clubId) throw new Error('seed: member has no active club')
// Flush PGlite to disk before the web server opens the same directory.
await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
console.log(`e2e seed: club ${clubId}, past match ${past.id}`)
