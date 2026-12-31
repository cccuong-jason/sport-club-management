import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  ConductReportList,
  ConductReportView,
  GivenRatingView,
  MatchRatingsView,
  MatchRostersView,
  OpenStrengthsList,
  OwnCardFace,
  OwnPlayerCard,
  PLAYER_CARD_TERMS_VERSION,
  PlayerCardProblemCode,
  PlayerDataExport,
  PlayerProfileView,
  Problem,
  PublicPlayerCard,
  ReportedPhotoList,
  StrengthsToPick,
  buildOpenApiDocument,
  playerCardRoutes,
} from '@scm/contract'
import {
  acceptMatchPost,
  createConfigReader,
  createGame,
  createMatchPost,
  joinGame,
  openMatchPost,
  PLAYER_CARD_RULES_JSON,
  publishConfig,
  reportMatchResult,
  runGameSweep,
  runPlayerStatsRefresh,
  schema,
  type Database,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { createPgliteDatabase } from '@scm/core/pglite'
import { createApp } from '../src/app'
import type { Authenticator } from '../src/auth'
import { internalAuthFromTokens } from '../src/internal-auth'
import { fixedWindowLimiter } from '../src/rate-limit'

/*
 * Player card API end to end on PGlite (real migrations and RLS): every route, its success,
 * auth and validation answers, cross-club access, and every specific problem code. A fake
 * authenticator maps "Bearer user:<id>" to that user.
 */

let db: Database
const T0 = new Date('2027-09-01T00:00:00Z')
const H = 3_600_000
let clock = T0
const at = (h: number) => new Date(T0.getTime() + h * H)
const OPERATOR_TOKEN = 'operator-token-'.padEnd(40, 'x')
const SERVICE_TOKEN = 'service-token-'.padEnd(40, 'y')
const auth: Authenticator = {
  authenticate: async (h) =>
    h?.startsWith('Bearer user:') ? { userId: h.slice('Bearer user:'.length) } : null,
}
let app: ReturnType<typeof createApp>

type Club = { id: string; admin: string; players: string[] }
let A: Club
let B: Club
let O: Club
/** A member of A without a player card. */
let noCard: string

async function seedClub(name: string, size: number): Promise<Club> {
  const users = await db
    .insert(schema.users)
    .values(
      Array.from({ length: size }, (_, i) => ({
        name: `${name} ${i}`,
        email: `${name}.${i}@example.test`,
      })),
    )
    .returning({ id: schema.users.id })
  const ids = users.map((u) => u.id)
  const [club] = await db
    .insert(schema.clubs)
    .values({
      name: `${name} FC`,
      sport: 'football',
      inviteCode: `INV${name.toUpperCase()}`,
      createdBy: ids[0]!,
    })
    .returning({ id: schema.clubs.id })
  await db.insert(schema.clubMembers).values(
    ids.map((userId, i) => ({
      clubId: club!.id,
      userId,
      role: i === 0 ? ('admin' as const) : ('member' as const),
      status: 'active' as const,
    })),
  )
  return { id: club!.id, admin: ids[0]!, players: ids }
}

function call(method: string, path: string, user?: string, body?: unknown, bearer?: string) {
  const headers: Record<string, string> = {}
  if (user) headers.authorization = `Bearer user:${user}`
  if (bearer) headers.authorization = `Bearer ${bearer}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  return app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function ok<T>(res: Response, parse: { parse: (v: unknown) => T }, status = 200) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  return parse.parse(JSON.parse(text))
}

const seen = new Set<string>()
async function problem(res: Response, status: number, code: string) {
  const text = await res.text()
  expect(res.status, text).toBe(status)
  expect(res.headers.get('content-type')).toBe('application/problem+json')
  const p = Problem.parse(JSON.parse(text))
  expect(p.code).toBe(code)
  seen.add(code)
  return p
}

const profile = (name: string, over: object = {}) => ({
  displayName: name,
  positions: ['DEF', 'MID'],
  homeProvince: 'ha-noi',
  acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
  ...over,
})

const mbase = (c: Club, matchId: string) => `/v1/clubs/${c.id}/matches/${matchId}`
const roster = (c: Club, n = 5, from = 0) => ({
  entries: c.players.slice(from, from + n).map((userId) => ({ userId, attendance: 'played' })),
})
const admin = (c: Club) => ({ clubId: c.id, userId: c.admin, role: 'admin' as const })

/**
 * A match A hosts against B at `kickoff` hours, both results in (A wins). Football unless
 * `sport` says otherwise (a sport without pitch sizes has strengths, no ratings, ADR 0076).
 */
async function match(kickoff: number, report = true, sport?: 'volleyball') {
  const d = await createMatchPost(
    db,
    admin(A),
    {
      venueName: 'Pitch 4',
      startsAt: at(kickoff).toISOString(),
      endsAt: at(kickoff + 1.5).toISOString(),
      ...(sport ? { sport, pitchType: null } : { pitchType: 'five_a_side' as const }),
      levelMin: 1,
      levelMax: 5,
      feeSplit: 'split_even',
      depositAmount: 0,
    },
    at(kickoff - 50),
  )
  await openMatchPost(db, admin(A), d.id, at(kickoff - 50))
  await acceptMatchPost(db, admin(B), d.shareToken, at(kickoff - 49))
  if (report) {
    const score = { outcome: 'played' as const, hostScore: 2, guestScore: 1 }
    await reportMatchResult(db, admin(A), d.id, score, at(kickoff + 2))
    await reportMatchResult(db, admin(B), d.id, score, at(kickoff + 2))
  }
  return d.id
}

/** Both rosters (5 players each) submitted and confirmed through the API at `hour`. */
async function confirmed(matchId: string, hour: number) {
  clock = at(hour)
  await ok(await call('PUT', `${mbase(A, matchId)}/roster`, A.admin, roster(A)), MatchRostersView)
  await ok(await call('PUT', `${mbase(B, matchId)}/roster`, B.admin, roster(B)), MatchRostersView)
  for (const c of [A, B])
    await ok(
      await call('POST', `${mbase(c, matchId)}/opponent-roster`, c.admin, {
        action: 'confirm',
        version: 1,
      }),
      MatchRostersView,
    )
}

const entryId = async (viewer: Club, matchId: string, displayName: string) => {
  const v = await ok(
    await call('GET', `${mbase(viewer, matchId)}/player-ratings`, viewer.admin),
    MatchRatingsView,
  )
  return v.rateable.find((r) => r.displayName === displayName)!.entryId
}

beforeAll(async () => {
  db = await createPgliteDatabase('pglite://memory')
  await migratePglite(db)
  A = await seedClub('alpha', 14)
  B = await seedClub('bravo', 6)
  O = await seedClub('other', 2)
  app = createApp({
    db,
    auth,
    now: () => clock,
    // No cache: a published rules version applies to the next request (ADR 0044).
    config: createConfigReader(db, { ttlMs: 0 }),
    internalAuth: internalAuthFromTokens([
      { token: OPERATOR_TOKEN, principal: { kind: 'operator', id: 'ops-1' } },
      { token: SERVICE_TOKEN, principal: { kind: 'service', id: 'ingest' } },
    ]),
  })
  clock = at(0)
  // Every player has a card except A's last member.
  noCard = A.players[13]!
  for (const [c, tag] of [
    [A, 'A'],
    [B, 'B'],
    [O, 'O'],
  ] as const)
    for (const [i, u] of c.players.entries())
      if (u !== noCard)
        await ok(
          await call('PUT', '/v1/me/player-profile', u, profile(`${tag}${i}`)),
          OwnPlayerCard,
        )
}, 180_000)

afterAll(async () => {
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close()
})

describe('contract', () => {
  test('every route is in the OpenAPI document', () => {
    const doc = buildOpenApiDocument({ title: 't', version: '0' }) as {
      paths: Record<string, Record<string, unknown>>
    }
    for (const r of Object.values(playerCardRoutes))
      expect(doc.paths[r.path]?.[r.method], r.operationId).toBeDefined()
  })
})

describe('own card routes', () => {
  test('auth, validation, consent, card, visibility, public card', async () => {
    await problem(await call('GET', '/v1/me/player-card'), 401, 'unauthenticated')
    await problem(await call('GET', '/v1/me/player-card', noCard), 404, 'profile_required')
    await problem(
      await call('PUT', '/v1/me/player-profile', noCard, profile('x', { positions: [] })),
      400,
      'validation_failed',
    )
    await problem(await call('PUT', '/v1/me/player-profile', noCard, '{nope'), 400, 'bad_request')
    await problem(
      await call(
        'PUT',
        '/v1/me/player-profile',
        noCard,
        profile('Late', { acceptedTermsVersion: '2001-01-01' }),
      ),
      409,
      'consent_required',
    )
    await problem(
      await call('POST', '/v1/me/player-profile/visibility', noCard, { visibility: 'public' }),
      404,
      'profile_required',
    )

    const u = A.players[1]!
    const own = await ok(await call('GET', '/v1/me/player-card', u), OwnPlayerCard)
    expect(own.profile).toMatchObject({ displayName: 'A1', visibility: 'private' })
    await problem(
      await call('POST', '/v1/me/player-profile/visibility', u, { visibility: 'loud' }),
      400,
      'validation_failed',
    )
    const pub = await ok(
      await call('POST', '/v1/me/player-profile/visibility', u, { visibility: 'public' }),
      PlayerProfileView,
    )
    const res = await call('GET', `/v1/player-cards/${pub.shareSlug}`)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const card = await ok(res, PublicPlayerCard)
    expect(card).toMatchObject({ displayName: 'A1', level: null, strengths: [] })
    expect(card.og).toMatchObject({ path: `/p/${pub.shareSlug}`, imageUrl: null })
    await problem(await call('GET', '/v1/player-cards/not-a-slug'), 400, 'validation_failed')
    await ok(
      await call('POST', '/v1/me/player-profile/visibility', u, { visibility: 'private' }),
      PlayerProfileView,
    )
    await problem(await call('GET', `/v1/player-cards/${pub.shareSlug}`), 404, 'not_found')
  })
})

describe('rosters', () => {
  let m: string

  beforeAll(async () => {
    m = await match(100)
  })

  test('route answers: auth, club, admin, validation', async () => {
    clock = at(103)
    await problem(await call('GET', `${mbase(A, m)}/rosters`), 401, 'unauthenticated')
    await problem(await call('GET', `${mbase(A, m)}/rosters`, O.admin), 404, 'not_found')
    await problem(await call('GET', `${mbase(O, m)}/rosters`, O.admin), 404, 'not_found')
    await problem(
      await call('PUT', `${mbase(O, m)}/roster`, O.admin, roster(O, 2)),
      404,
      'not_found',
    )
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.players[2], roster(A)),
      403,
      'forbidden',
    )
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, { entries: [] }),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', `${mbase(A, m)}/opponent-roster`, A.admin, { action: 'maybe' }),
      400,
      'validation_failed',
    )
    const empty = await ok(
      await call('GET', `${mbase(A, m)}/rosters`, A.players[3]),
      MatchRostersView,
    )
    expect(empty).toMatchObject({ rosters: [], confirmedAt: null })
  })

  test('every roster refusal has its code', async () => {
    clock = at(103)
    const open = await match(300, false)
    await problem(
      await call('PUT', `${mbase(A, open)}/roster`, A.admin, roster(A)),
      409,
      'match_not_played',
    )
    clock = at(103)
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, roster(A, 3)),
      409,
      'roster_too_small',
    )
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, roster(A, 13)),
      409,
      'roster_too_large',
    )
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, {
        entries: [...roster(A, 4).entries, { userId: B.players[1], attendance: 'played' }],
      }),
      409,
      'roster_player_not_member',
    )
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, {
        entries: [...roster(A, 4).entries, { userId: A.players[1], attendance: 'no_show' }],
      }),
      409,
      'roster_player_duplicate',
    )
    await problem(
      await call('POST', `${mbase(B, m)}/opponent-roster`, B.admin, {
        action: 'confirm',
        version: 1,
      }),
      409,
      'roster_not_submitted',
    )
    // A player who is a member of both clubs, listed by both.
    const both = A.players[12]!
    await db
      .insert(schema.clubMembers)
      .values({ clubId: B.id, userId: both, role: 'member', status: 'active' })
    await ok(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, {
        entries: [...roster(A, 4).entries, { userId: both, attendance: 'played' }],
      }),
      MatchRostersView,
    )
    await problem(
      await call('PUT', `${mbase(B, m)}/roster`, B.admin, {
        entries: [...roster(B, 4).entries, { userId: both, attendance: 'played' }],
      }),
      409,
      'roster_player_on_other_side',
    )
    await ok(await call('PUT', `${mbase(A, m)}/roster`, A.admin, roster(A)), MatchRostersView)
    await problem(
      await call('POST', `${mbase(B, m)}/opponent-roster`, B.admin, {
        action: 'confirm',
        version: 1,
      }),
      409,
      'roster_version_changed',
    )
    await ok(
      await call('POST', `${mbase(B, m)}/opponent-roster`, B.admin, {
        action: 'dispute',
        version: 2,
        reason: 'player_not_present',
      }),
      MatchRostersView,
    )
    await problem(
      await call('POST', `${mbase(B, m)}/opponent-roster`, B.admin, {
        action: 'dispute',
        version: 2,
        reason: 'other',
      }),
      409,
      'roster_not_disputable',
    )
    await ok(
      await call('POST', `${mbase(B, m)}/opponent-roster`, B.admin, {
        action: 'confirm',
        version: 2,
      }),
      MatchRostersView,
    )
    await problem(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, roster(A)),
      409,
      'roster_already_confirmed',
    )
    clock = at(101.5 + 7 * 24 + 1)
    await problem(
      await call('PUT', `${mbase(B, m)}/roster`, B.admin, roster(B)),
      409,
      'roster_window_closed',
    )
  })

  test('the submit window comes from the config store (ADR 0044)', async () => {
    const live = await match(400)
    const admin = { kind: 'cli', name: 'test', role: 'admin' } as const
    const v = await publishConfig(db, admin, 'player_card', {
      document: {
        ...PLAYER_CARD_RULES_JSON,
        roster: { ...PLAYER_CARD_RULES_JSON.roster, submitWindowDays: 1 },
      },
      baseVersion: 0,
    })
    // Two days after the match: inside the default 7 days, outside the published 1 day.
    clock = at(401.5 + 48)
    await problem(
      await call('PUT', `${mbase(A, live)}/roster`, A.admin, roster(A)),
      409,
      'roster_window_closed',
    )
    await publishConfig(db, admin, 'player_card', {
      document: PLAYER_CARD_RULES_JSON,
      baseVersion: v.version,
    })
    await ok(await call('PUT', `${mbase(A, live)}/roster`, A.admin, roster(A)), MatchRostersView)
  })
})

describe('ratings', () => {
  let m: string

  beforeAll(async () => {
    m = await match(500)
  })

  test('closed before both rosters are confirmed; then rules, caps and edits', async () => {
    clock = at(503)
    await ok(
      await call('PUT', `${mbase(A, m)}/roster`, A.admin, {
        entries: [...roster(A, 4).entries, { userId: noCard, attendance: 'played' }],
      }),
      MatchRostersView,
    )
    const early = await ok(
      await call('GET', `${mbase(B, m)}/player-ratings`, B.players[1]),
      MatchRatingsView,
    )
    expect(early.open).toBe(false)
    const rosters = await ok(await call('GET', `${mbase(B, m)}/rosters`, B.admin), MatchRostersView)
    const someEntry = rosters.rosters[0]!.entries[1]!.id
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${someEntry}`, B.players[1], { pace: 4 }),
      409,
      'rosters_not_confirmed',
    )
    await ok(await call('PUT', `${mbase(B, m)}/roster`, B.admin, roster(B)), MatchRostersView)
    for (const c of [A, B])
      await ok(
        await call('POST', `${mbase(c, m)}/opponent-roster`, c.admin, {
          action: 'confirm',
          version: 1,
        }),
        MatchRostersView,
      )

    const rater = B.players[1]!
    const view = await ok(
      await call('GET', `${mbase(B, m)}/player-ratings`, rater),
      MatchRatingsView,
    )
    expect(view).toMatchObject({ open: true, opponentsLeft: 3 })
    // The player without a card is not offered.
    expect(view.rateable.filter((r) => r.relation === 'opponent')).toHaveLength(4)
    const unrated = rosters.rosters[0]!.entries.find((e) => !e.hasCard)!.id
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${unrated}`, rater, { pace: 4 }),
      403,
      'player_not_rateable',
    )
    const [e1, e2, e3, e4] = await Promise.all(
      ['A0', 'A1', 'A2', 'A3'].map((n) => entryId(B, m, n)),
    )
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${e1}`, rater, { pace: 9 }),
      400,
      'validation_failed',
    )
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${e1}`, O.admin, { pace: 4 }),
      404,
      'not_found',
    )
    for (const e of [e1, e2, e3])
      await ok(
        await call('PUT', `${mbase(B, m)}/player-ratings/${e}`, rater, { pace: 4, stamina: 5 }),
        GivenRatingView,
      )
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${e4}`, rater, { pace: 4 }),
      409,
      'rating_cap_reached',
    )
    const edited = await ok(
      await call('PUT', `${mbase(B, m)}/player-ratings/${e1}`, rater, { passing: 2 }),
      GivenRatingView,
    )
    expect(edited).toMatchObject({ pace: null, passing: 2 })
    const selfEntry = (
      await ok(await call('GET', `${mbase(B, m)}/rosters`, rater), MatchRostersView)
    ).rosters
      .find((r) => r.ours)!
      .entries.find((e) => e.userId === rater)!.id
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${selfEntry}`, rater, { pace: 5 }),
      403,
      'cannot_rate_self',
    )
    // B's sixth member did not play.
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${e4}`, B.players[5], { pace: 3 }),
      403,
      'not_a_confirmed_participant',
    )
    // A player who is not in the roster and has no card.
    await problem(
      await call('PUT', `${mbase(A, m)}/player-ratings/${e4}`, A.players[11], { pace: 3 }),
      403,
      'not_a_confirmed_participant',
    )
    clock = at(503 + 73)
    await problem(
      await call('PUT', `${mbase(B, m)}/player-ratings/${e1}`, rater, { pace: 5 }),
      409,
      'rating_window_closed',
    )
  })

  test('a participant without a card cannot rate', async () => {
    clock = at(504)
    const target = await entryId(B, m, 'A2').catch(() => null)
    const any = target ?? (await entryId(A, m, 'B1'))
    await problem(
      await call('PUT', `${mbase(A, m)}/player-ratings/${any}`, noCard, { pace: 3 }),
      404,
      'profile_required',
    )
  })
})

describe('fair-play reports', () => {
  let m: string
  let reportId: string

  beforeAll(async () => {
    m = await match(700)
    await confirmed(m, 703)
  })

  test('file, list, accept, operator resolution, and every refusal', async () => {
    clock = at(704)
    const rosters = await ok(await call('GET', `${mbase(B, m)}/rosters`, B.admin), MatchRostersView)
    const theirs = rosters.rosters.find((r) => !r.ours)!.entries
    const ours = rosters.rosters.find((r) => r.ours)!.entries
    const path = `${mbase(B, m)}/conduct-reports`
    await problem(
      await call('POST', path, B.admin, { entryId: theirs[0]!.id, reason: 'x' }),
      400,
      'validation_failed',
    )
    await problem(
      await call('POST', path, B.players[1], { entryId: theirs[0]!.id, reason: 'cheating' }),
      403,
      'forbidden',
    )
    await problem(
      await call('POST', path, B.admin, { entryId: ours[0]!.id, reason: 'cheating' }),
      403,
      'cannot_report_own_player',
    )
    const filed = await ok(
      await call('POST', path, B.admin, { entryId: theirs[0]!.id, reason: 'abusive_language' }),
      ConductReportView,
      201,
    )
    reportId = filed.id
    await problem(
      await call('POST', path, B.admin, { entryId: theirs[0]!.id, reason: 'cheating' }),
      409,
      'already_reported',
    )
    const list = await ok(
      await call('GET', `${mbase(A, m)}/conduct-reports`, A.players[2]),
      ConductReportList,
    )
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ byUs: false, status: 'open' })
    await problem(await call('GET', `${mbase(A, m)}/conduct-reports`, O.admin), 404, 'not_found')

    const accept = (c: Club, user = c.admin) =>
      call('POST', `/v1/clubs/${c.id}/conduct-reports/${reportId}/accept`, user)
    await problem(await accept(B), 403, 'not_reported_club')
    await problem(await accept(A, A.players[3]), 403, 'forbidden')
    await problem(await accept(O), 404, 'not_found')
    expect(await ok(await accept(A), ConductReportView)).toMatchObject({ status: 'upheld' })
    await problem(await accept(A), 409, 'report_not_open')

    const second = await ok(
      await call('POST', path, B.admin, { entryId: theirs[1]!.id, reason: 'cheating' }),
      ConductReportView,
      201,
    )
    const resolve = `/internal/conduct-reports/${second.id}/resolve`
    await problem(
      await call('POST', resolve, undefined, { decision: 'upheld' }),
      401,
      'unauthenticated',
    )
    await problem(
      await call('POST', resolve, undefined, { decision: 'upheld' }, SERVICE_TOKEN),
      403,
      'forbidden',
    )
    await problem(
      await call('POST', resolve, undefined, { decision: 'maybe' }, OPERATOR_TOKEN),
      400,
      'validation_failed',
    )
    await problem(
      await call(
        'POST',
        '/internal/conduct-reports/01938a2b-0000-7000-8000-000000000000/resolve',
        undefined,
        { decision: 'upheld' },
        OPERATOR_TOKEN,
      ),
      404,
      'not_found',
    )
    expect(
      await ok(await call('POST', resolve, undefined, { decision: 'rejected' }, OPERATOR_TOKEN), {
        parse: (v) => v as { status: string },
      }),
    ).toEqual({ id: second.id, status: 'rejected' })
    await problem(
      await call('POST', resolve, undefined, { decision: 'upheld' }, OPERATOR_TOKEN),
      409,
      'report_not_open',
    )

    clock = at(701.5 + 7 * 24 + 1)
    await problem(
      await call('POST', path, B.admin, { entryId: theirs[2]!.id, reason: 'cheating' }),
      409,
      'report_window_closed',
    )
  })

  test('the upheld report reaches the reputation after the stats job', async () => {
    await runPlayerStatsRefresh(db, at(900))
    const card = await ok(await call('GET', '/v1/me/player-card', A.admin), OwnPlayerCard)
    expect(card.reputation.fairPlayReportsUpheld).toBe(1)
    expect(card.reputation.matchesPlayed).toBeGreaterThanOrEqual(1)
  })
})

describe('data rights', () => {
  test('export, then delete; afterwards nothing is left to read', async () => {
    const u = B.players[1]!
    await problem(await call('GET', '/v1/me/player-profile/export'), 401, 'unauthenticated')
    await problem(
      await call('GET', '/v1/me/player-profile/export', noCard),
      404,
      'profile_required',
    )
    const res = await call('GET', '/v1/me/player-profile/export', u)
    expect(res.headers.get('content-disposition')).toContain('attachment')
    const data = await ok(res, PlayerDataExport)
    expect(data.ratingsGiven.length).toBeGreaterThan(0)
    await problem(await call('DELETE', '/v1/me/player-profile'), 401, 'unauthenticated')
    const del = await call('DELETE', '/v1/me/player-profile', u)
    expect(del.status).toBe(204)
    await problem(await call('GET', '/v1/me/player-card', u), 404, 'profile_required')
    await problem(await call('DELETE', '/v1/me/player-profile', u), 404, 'profile_required')
  })
})

describe('the look of a card', () => {
  const look = '/v1/me/player-card/look'
  const photo = '/v1/me/player-card/photo'
  const files = new Map<string, Uint8Array>()
  const png = async () =>
    (
      await sharp({ create: { width: 300, height: 400, channels: 3, background: '#a03010' } })
        .png()
        .toBuffer()
    ).toString('base64')

  test('design, colour and picture; the picture follows the card', async () => {
    const u = A.players[2]!
    const withFiles = createApp({
      db,
      auth,
      now: () => clock,
      internalAuth: internalAuthFromTokens([
        { token: OPERATOR_TOKEN, principal: { kind: 'operator', id: 'ops-1' } },
      ]),
      storage: {
        put: async (k, b) => void files.set(k, b),
        get: async (k) =>
          files.has(k) ? { bytes: files.get(k)!, contentType: 'image/webp' } : null,
        delete: async (k) => void files.delete(k),
        url: (k) => k,
      },
    })
    await problem(await call('GET', look), 401, 'unauthenticated')
    await problem(await call('GET', look, noCard), 404, 'profile_required')
    await problem(
      await call('PUT', look, u, { colour: { hue: 10, depth: 50, css: 'red' } }),
      400,
      'validation_failed',
    )
    await problem(await call('PUT', look, u, { design: 'hundred' }), 403, 'design_not_earned')
    const saved = await ok(
      await call('PUT', look, u, { colour: { hue: 10, depth: 50 } }),
      OwnCardFace,
    )
    expect(saved.colour).toEqual({ hue: 10, depth: 50 })
    // Without storage: said, not half done.
    await problem(
      await call('PUT', photo, u, { data: await png(), cutout: false }),
      503,
      'unavailable',
    )

    const plain = app
    app = withFiles
    try {
      await problem(
        await call('PUT', photo, u, { data: 'bm90IGEgcGljdHVyZQ==', cutout: false }),
        400,
        'validation_failed',
      )
      await problem(await call('GET', photo, u), 404, 'not_found')
      const face = await ok(
        await call('PUT', photo, u, { data: await png(), cutout: false }),
        OwnCardFace,
      )
      expect(face.photo!.path).toMatch(/^\/v1\/me\/player-card\/photo\?v=/)
      const own = await call('GET', face.photo!.path, u)
      expect(own.headers.get('content-type')).toBe('image/webp')
      expect(own.headers.get('cache-control')).toBe('private, no-store')

      const { shareSlug } = await ok(
        await call('POST', '/v1/me/player-profile/visibility', u, { visibility: 'public' }),
        PlayerProfileView,
      )
      const card = await ok(await call('GET', `/v1/player-cards/${shareSlug}`), PublicPlayerCard)
      const res = await call('GET', card.face.photo!.path)
      expect(res.status).toBe(200)
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      // Private takes the picture and the card away with the next request; the old link works after.
      const see = (visibility: string) =>
        call('POST', '/v1/me/player-profile/visibility', u, { visibility })
      expect((await see('private')).status).toBe(200)
      await problem(await call('GET', card.face.photo!.path), 404, 'not_found')
      await problem(await call('GET', `/v1/player-cards/${shareSlug}`), 404, 'not_found')
      expect((await ok(await see('public'), PlayerProfileView)).shareSlug).toBe(shareSlug)

      const report = `/v1/player-cards/${shareSlug}/photo/report`
      await problem(
        await call('POST', report, undefined, { reason: 'other' }),
        401,
        'unauthenticated',
      )
      await problem(
        await call('POST', report, O.admin, { reason: 'ugly' }),
        400,
        'validation_failed',
      )
      expect((await call('POST', report, O.admin, { reason: 'offensive' })).status).toBe(204)
      await problem(await call('GET', card.face.photo!.path), 404, 'not_found')

      const list = '/internal/card-photos/reported'
      await problem(await call('GET', list, O.admin), 401, 'unauthenticated')
      const waiting = await ok(
        await call('GET', list, undefined, undefined, OPERATOR_TOKEN),
        ReportedPhotoList,
      )
      expect(waiting.items).toEqual([
        expect.objectContaining({ displayName: 'A2', reasons: ['offensive'] }),
      ])
      const decide = `/internal/card-photos/${waiting.items[0]!.id}/decide`
      const remove = { decision: 'remove' }
      expect((await call('POST', decide, undefined, remove, OPERATOR_TOKEN)).status).toBe(204)
      await problem(
        await call('POST', decide, undefined, remove, OPERATOR_TOKEN),
        409,
        'report_not_open',
      )
      expect(files.size).toBe(0)
      await ok(await call('PUT', photo, u, { data: await png(), cutout: true }), OwnCardFace)
      expect((await ok(await call('DELETE', photo, u), OwnCardFace)).photo).toBeNull()
      expect(files.size).toBe(0)
      // Gone with the card as well.
      await ok(await call('PUT', photo, u, { data: await png(), cutout: true }), OwnCardFace)
      expect((await call('DELETE', '/v1/me/player-profile', u)).status).toBe(204)
      expect(files.size).toBe(0)
    } finally {
      app = plain
    }
  })

  /** A picture that never arrives: whoever asks for its first byte is caught. */
  const unread = (a: typeof app, method: string, path: string, user: string) => {
    let read = false
    const body = new ReadableStream(
      {
        pull: (c) => {
          read = true
          c.enqueue(new TextEncoder().encode('{'))
          c.close()
        },
      },
      { highWaterMark: 0 },
    )
    const headers = { authorization: `Bearer user:${user}`, 'content-type': 'application/json' }
    const init: RequestInit & { duplex: 'half' } = { method, headers, body, duplex: 'half' }
    return { res: a.request(path, init), wasRead: () => read }
  }
  const report = `/v1/player-cards/${'a'.repeat(13)}/photo/report`

  test('ten pictures an hour and twenty reports a day for each person, shared by all instances', async () => {
    const [u, other] = [B.players[3]!, B.players[4]!]
    const second = createApp({ db, auth, now: () => clock })
    for (const [method, path, limit, hours] of [
      ['PUT', photo, 10, 1],
      ['POST', report, 20, 24],
    ] as const) {
      const before = clock
      // What is refused for another reason counts as well.
      for (let i = 0; i < limit; i++) {
        const res = await call(method, path, u, {})
        expect(res.status).toBe(400)
        expect(res.headers.get('ratelimit-remaining')).toBe(String(limit - 1 - i))
      }
      for (const instance of [app, second]) {
        const { res, wasRead } = unread(instance, method, path, u)
        const refused = await res
        expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
        await problem(refused, 429, 'rate_limited')
        expect(wasRead()).toBe(false)
      }
      expect((await call(method, path, other, {})).status).toBe(400)
      // Not signed in is said first, and spends nobody's budget.
      await problem(await call(method, path, undefined, {}), 401, 'unauthenticated')
      clock = new Date(clock.getTime() + 2 * hours * H)
      expect((await call(method, path, u, {})).status).toBe(400)
      clock = before
    }
  })

  test('pictures and reports are counted apart; taking a picture off is always possible', async () => {
    const u = B.players[2]!
    const none = () => fixedWindowLimiter({ limit: 0, windowMs: H })
    const some = () => fixedWindowLimiter({ limit: 5, windowMs: H })
    const a = createApp({
      db,
      auth,
      now: () => clock,
      cardLimiters: { photo: none(), report: some() },
    })
    const headers = { authorization: `Bearer user:${u}` }
    const send = (method: string, path: string) => a.request(path, { method, headers, body: '{}' })
    await problem(await send('PUT', photo), 429, 'rate_limited')
    expect((await send('POST', report)).status).toBe(400)
    expect((await a.request(photo, { method: 'DELETE', headers })).status).not.toBe(429)
  })

  test('the contract names the 429 of both', () => {
    expect(playerCardRoutes.putCardPhoto.responses).toHaveProperty('429')
    expect(playerCardRoutes.reportCardPhoto.responses).toHaveProperty('429')
  })
})

describe('strengths', () => {
  test('after a game of individual players', async () => {
    const who = { userId: O.admin }
    const [me, other] = [A.players[4]!, A.players[5]!]
    const g = await createGame(
      db,
      who,
      {
        sport: 'tennis',
        format: 'open_session',
        venueName: 'Court 1',
        venueLocation: { lat: 10.78, lng: 106.7 },
        startsAt: at(1500).toISOString(),
        endsAt: at(1502).toISOString(),
        capacity: 4,
        pricePerPerson: 0,
      },
      at(1450),
    )
    for (const userId of [me, other]) await joinGame(db, { userId }, g.id, {}, at(1451))
    await runGameSweep(db, { now: at(1503) })
    clock = at(1504)
    const path = `/v1/games/${g.id}/strengths`
    await problem(await call('GET', path), 401, 'unauthenticated')
    await problem(await call('GET', path, B.players[2]!), 404, 'not_found')
    const view = await ok(await call('GET', path, me), StrengthsToPick)
    expect(view.people).toHaveLength(1)
    expect(JSON.stringify(view)).not.toContain(other)
    const person = `${path}/${view.people[0]!.id}`
    await problem(await call('PUT', person, me, { skills: ['dink'] }), 400, 'skill_not_of_sport')
    await problem(await call('PUT', person, me, { skills: ['x'] }), 400, 'validation_failed')
    const saved = await ok(
      await call('PUT', person, me, { skills: ['serve', 'forehand'] }),
      StrengthsToPick,
    )
    expect(saved.people[0]!.skills).toEqual(['serve', 'forehand'])
    const open = await ok(await call('GET', '/v1/me/strengths', me), OpenStrengthsList)
    expect(open.items).toContainEqual(expect.objectContaining({ id: g.id, started: true }))
  })

  test('after a volleyball match: rosters and strengths, but no football ratings', async () => {
    const m = await match(1600, true, 'volleyball')
    await confirmed(m, 1603)
    const path = `${mbase(A, m)}/strengths`
    await problem(await call('GET', `${mbase(O, m)}/strengths`, O.admin), 404, 'not_found')
    const view = await ok(await call('GET', path, A.admin), StrengthsToPick)
    expect(view).toMatchObject({ sport: 'volleyball', open: true })
    const person = view.people[0]!.id
    const saved = await ok(
      await call('PUT', `${path}/${person}`, A.admin, { skills: ['reception'] }),
      StrengthsToPick,
    )
    expect(saved.people.find((p) => p.id === person)!.skills).toEqual(['reception'])
    await problem(
      await call('PUT', `${mbase(A, m)}/player-ratings/${person}`, A.admin, { pace: 4 }),
      409,
      'roster_not_supported',
    )
  })
})

describe('coverage of problem codes', () => {
  test('every player card problem code was answered by some route', () => {
    const missing = PlayerCardProblemCode.options.filter((c) => !seen.has(c))
    expect(missing).toEqual([])
  })
})
