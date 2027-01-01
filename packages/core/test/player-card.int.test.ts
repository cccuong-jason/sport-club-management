/**
 * Player card on a real Postgres (PGlite) with RLS (ADR 0039): profiles and consent, rosters
 * confirmed by the other side, the stats queue and its projections, peer ratings (window,
 * caps, idempotency, races), fair-play reports, the public card, erasure with anonymous
 * residuals, rebuild = incremental, and the walls (RLS, grants, cross-club access).
 */
import { PLAYER_CARD_TERMS_VERSION, type RosterAttendance } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub, withUser } from '../src/db/client'
import {
  matchRosterEntries,
  matchRosters,
  playerAttributeStats,
  playerConsentEvents,
  playerDirectory,
  playerProfiles,
  playerRatingResiduals,
  playerRatings,
  playerReputations,
  playerSkillMatches,
  playerSkillRatings,
  playerStatsQueue,
} from '../src/db/player-card-schema'
import { domainEvents } from '../src/db/outbox-schema'
import * as m from '../src/matches/repository'
import { registerDevice } from '../src/notifications'
import { savePlayerPreferences } from '../src/player-preferences'
import * as card from '../src/player-card/repository'
import { withPlayerStats } from '../src/player-card/repository/tx'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-04-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)

type Club = { id: string; admin: string; players: string[] }
let A: Club
let B: Club
let C: Club
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const member = (c: Club, i: number) => ctxOf(c.id, c.players[i]!, 'member')
const me = (userId: string) => ({ userId })

async function club(name: string, account: string, size = 7): Promise<Club> {
  const a = await seedUser(t, `${name}Admin`)
  const id = await seedClub(t, `${name} FC`, a)
  const players = [a]
  for (let i = 1; i < size; i++) {
    const u = await seedUser(t, `${name}Player${i}`)
    await seedMember(t, id, u)
    players.push(u)
  }
  const c = { id, admin: a, players }
  await m.setPaymentAccount(t.db, admin(c), {
    bankBin: '970436',
    accountNumber: account,
    accountName: `${name.toUpperCase()} ADMIN`,
  })
  return c
}

const profileInput = (name: string, over: object = {}) => ({
  displayName: name,
  positions: ['MID'],
  homeProvince: 'da-nang',
  acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
  ...over,
})

/** A match host vs guest at `kickoff` hours, both results reported (played, host wins). */
async function playedMatch(host: Club, guest: Club, kickoff: number, report = true) {
  const d = await m.createMatchPost(
    t.db,
    admin(host),
    {
      venueName: 'Pitch 1',
      startsAt: at(kickoff).toISOString(),
      endsAt: at(kickoff + 1.5).toISOString(),
      pitchType: 'five_a_side',
      levelMin: 1,
      levelMax: 5,
      feeSplit: 'split_even',
      depositAmount: 0,
    },
    at(kickoff - 100),
  )
  await m.openMatchPost(t.db, admin(host), d.id, at(kickoff - 100))
  await m.acceptMatchPost(t.db, admin(guest), d.shareToken, at(kickoff - 99))
  if (report) {
    const score = { outcome: 'played' as const, hostScore: 3, guestScore: 1 }
    await m.reportMatchResult(t.db, admin(host), d.id, score, at(kickoff + 2))
    await m.reportMatchResult(t.db, admin(guest), d.id, score, at(kickoff + 2.5))
  }
  return d.id
}

const entries = (c: Club, attendance: Partial<Record<number, RosterAttendance>> = {}, n = 6) =>
  c.players.slice(0, n).map((userId, i) => ({ userId, attendance: attendance[i] ?? 'played' }))

/** Both rosters submitted and confirmed by the other side at `hour`. */
async function confirmedRosters(matchId: string, host: Club, guest: Club, hour: number) {
  await card.submitMatchRoster(t.db, admin(host), matchId, { entries: entries(host) }, at(hour))
  await card.submitMatchRoster(t.db, admin(guest), matchId, { entries: entries(guest) }, at(hour))
  await card.answerOpponentRoster(
    t.db,
    admin(guest),
    matchId,
    { action: 'confirm', version: 1 },
    at(hour),
  )
  return card.answerOpponentRoster(
    t.db,
    admin(host),
    matchId,
    { action: 'confirm', version: 1 },
    at(hour),
  )
}

/** Expects a query to fail on a privilege (drizzle wraps the driver error). */
async function denied(p: Promise<unknown>, what: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err, what).not.toBeNull()
  const cause = (err as { cause?: { message?: string } }).cause
  expect(String(cause?.message ?? (err as Error).message), what).toMatch(/permission denied/)
}

const drain = (hour: number) => card.runPlayerStatsRefresh(t.db, at(hour))

async function entryOf(matchId: string, userId: string) {
  const [e] = await t.raw
    .select()
    .from(matchRosterEntries)
    .where(and(eq(matchRosterEntries.matchId, matchId), eq(matchRosterEntries.userId, userId)))
  return e!
}

/** Projection rows as superuser (ground truth). */
async function snapshot() {
  const order = (xs: Record<string, unknown>[]) => xs.map((x) => JSON.stringify(x)).sort()
  const strip = <T extends Record<string, unknown>>(rows: T[]) =>
    rows.map(({ updatedAt: _u, ...rest }) => rest)
  return {
    reputations: order(strip(await t.raw.select().from(playerReputations))),
    skills: order(
      strip(await t.raw.select().from(playerSkillRatings)).map((r) => ({
        ...r,
        mu: Number(r.mu.toFixed(9)),
        sigma: Number(r.sigma.toFixed(9)),
      })),
    ),
    attributes: order(
      strip(await t.raw.select().from(playerAttributeStats)).map((r) => ({
        ...r,
        mean: Number(r.mean.toFixed(9)),
        weight: Number(r.weight.toFixed(9)),
      })),
    ),
  }
}

beforeAll(async () => {
  t = await createTestDb()
  A = await club('Alpha', '10001000')
  B = await club('Bravo', '20002000')
  C = await club('Charlie', '30003000')
  for (const c of [A, B, C])
    for (const [i, u] of c.players.entries())
      await card.upsertPlayerProfile(t.db, me(u), profileInput(`${c.id.slice(0, 4)} P${i}`), at(0))
})

afterAll(async () => {
  await t?.close()
})

describe('profiles and consent', () => {
  test('no card until consent to the current terms', async () => {
    const u = await seedUser(t, 'Newcomer')
    await expect(card.getOwnPlayerCard(t.db, me(u))).rejects.toMatchObject({
      problemCode: 'profile_required',
    })
    await expect(
      card.upsertPlayerProfile(
        t.db,
        me(u),
        profileInput('New', { acceptedTermsVersion: '2020-01-01' }),
      ),
    ).rejects.toMatchObject({ problemCode: 'consent_required' })
    const own = await card.upsertPlayerProfile(t.db, me(u), profileInput('New'), at(1))
    expect(own.profile).toMatchObject({
      displayName: 'New',
      visibility: 'private',
      shareSlug: null,
    })
    expect(own.level).toBeNull()
    // Editing under the same terms logs no second consent.
    await card.upsertPlayerProfile(t.db, me(u), profileInput('New Name'), at(2))
    const events = await t.raw
      .select()
      .from(playerConsentEvents)
      .where(eq(playerConsentEvents.userId, u))
    expect(events.map((e) => e.action)).toEqual(['granted'])
    const [dir] = await t.raw.select().from(playerDirectory).where(eq(playerDirectory.userId, u))
    expect(dir!.displayName).toBe('New Name')
  })

  test('public card: opt in, rotate, hide', async () => {
    const u = A.players[5]!
    await expect(card.getPublicPlayerCard(t.db, 'aaaaaaaaaaaaa')).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(card.getPublicPlayerCard(t.db, 'NOT-A-SLUG')).rejects.toMatchObject({
      code: 'not_found',
    })
    const v1 = await card.setCardVisibility(t.db, me(u), { visibility: 'public' }, at(1))
    expect(v1.shareSlug).toMatch(/^[a-z2-7]{13}$/)
    const pub = await card.getPublicPlayerCard(t.db, v1.shareSlug!, at(1))
    expect(pub).toMatchObject({ slug: v1.shareSlug, level: null, strengths: [] })
    expect(JSON.stringify(pub)).not.toContain(u)
    // Publishing again keeps the link; rotating replaces it.
    const same = await card.setCardVisibility(t.db, me(u), { visibility: 'public' }, at(2))
    expect(same.shareSlug).toBe(v1.shareSlug)
    const v2 = await card.setCardVisibility(
      t.db,
      me(u),
      { visibility: 'public', rotateSlug: true },
      at(3),
    )
    expect(v2.shareSlug).not.toBe(v1.shareSlug)
    await expect(card.getPublicPlayerCard(t.db, v1.shareSlug!)).rejects.toMatchObject({
      code: 'not_found',
    })
    await card.setCardVisibility(t.db, me(u), { visibility: 'private' }, at(4))
    await expect(card.getPublicPlayerCard(t.db, v2.shareSlug!)).rejects.toMatchObject({
      code: 'not_found',
    })
    // A slug collision is retried with a new slug.
    const w = A.players[4]!
    const taken = (
      await card.setCardVisibility(t.db, me(A.players[3]!), { visibility: 'public' }, at(5))
    ).shareSlug!
    let calls = 0
    const random = (n: number) => {
      calls += 1
      if (calls === 1) {
        // Bytes that encode to the taken slug are hard to forge; collide via the DB instead.
        return new Uint8Array(n)
      }
      return crypto.getRandomValues(new Uint8Array(n))
    }
    await t.raw
      .update(playerProfiles)
      .set({ shareSlug: 'aaaaaaaaaaaaa', visibility: 'public' })
      .where(eq(playerProfiles.userId, A.players[3]!))
    const v3 = await card.setCardVisibility(t.db, me(w), { visibility: 'public' }, at(6), random)
    expect(calls).toBe(2)
    expect(v3.shareSlug).not.toBe('aaaaaaaaaaaaa')
    await t.raw
      .update(playerProfiles)
      .set({ shareSlug: taken })
      .where(eq(playerProfiles.userId, A.players[3]!))
  })
})

describe('rosters', () => {
  let match: string

  beforeAll(async () => {
    match = await playedMatch(A, B, 200)
  })

  test('only a played match, only admins, only members', async () => {
    const open = await playedMatch(A, B, 400, false)
    await expect(
      card.submitMatchRoster(t.db, admin(A), open, { entries: entries(A) }, at(402)),
    ).rejects.toMatchObject({ problemCode: 'match_not_played' })
    await expect(
      card.submitMatchRoster(t.db, member(A, 1), match, { entries: entries(A) }, at(203)),
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      card.submitMatchRoster(
        t.db,
        admin(A),
        match,
        { entries: [...entries(A, {}, 4), { userId: B.players[1]!, attendance: 'played' }] },
        at(203),
      ),
    ).rejects.toMatchObject({ problemCode: 'roster_player_not_member' })
    await expect(
      card.submitMatchRoster(t.db, admin(A), match, { entries: entries(A, {}, 3) }, at(203)),
    ).rejects.toMatchObject({ problemCode: 'roster_too_small' })
    await expect(
      card.submitMatchRoster(
        t.db,
        admin(A),
        match,
        { entries: entries(A) },
        at(201.5 + 7 * 24 + 1),
      ),
    ).rejects.toMatchObject({ problemCode: 'roster_window_closed' })
    await expect(
      card.answerOpponentRoster(t.db, admin(B), match, { action: 'confirm', version: 1 }, at(203)),
    ).rejects.toMatchObject({ problemCode: 'roster_not_submitted' })
  })

  test('a player listed by both sides is refused', async () => {
    const both = A.players[6]!
    const m2 = await playedMatch(A, B, 600)
    await seedMember(t, B.id, both)
    await card.submitMatchRoster(
      t.db,
      admin(A),
      m2,
      { entries: [...entries(A, {}, 4), { userId: both, attendance: 'played' }] },
      at(603),
    )
    await expect(
      card.submitMatchRoster(
        t.db,
        admin(B),
        m2,
        { entries: [...entries(B, {}, 4), { userId: both, attendance: 'played' }] },
        at(603),
      ),
    ).rejects.toMatchObject({ problemCode: 'roster_player_on_other_side' })
    await t.raw.execute(sql`delete from club_members where club_id = ${B.id} and user_id = ${both}`)
  })

  test('submit, dispute, resubmit, confirm; rating invites follow', async () => {
    const a = await card.submitMatchRoster(
      t.db,
      admin(A),
      match,
      { entries: entries(A, { 5: 'no_show' }) },
      at(203),
    )
    expect(a.rosters).toHaveLength(1)
    expect(a.rosters[0]).toMatchObject({
      side: 'host',
      ours: true,
      status: 'submitted',
      version: 1,
    })
    expect(a.rosters[0]!.entries.every((e) => e.userId !== null && e.hasCard)).toBe(true)
    // The other side sees names, never user ids.
    const seen = await card.getMatchRosters(t.db, member(B, 2), match, at(203))
    expect(seen.rosters[0]).toMatchObject({ ours: false })
    expect(seen.rosters[0]!.entries.every((e) => e.userId === null && e.displayName)).toBe(true)

    await card.submitMatchRoster(t.db, admin(B), match, { entries: entries(B) }, at(204))
    await card.answerOpponentRoster(
      t.db,
      admin(A),
      match,
      { action: 'dispute', version: 1, reason: 'player_missing' },
      at(205),
    )
    await expect(
      card.answerOpponentRoster(
        t.db,
        admin(A),
        match,
        { action: 'dispute', version: 1, reason: 'other' },
        at(205),
      ),
    ).rejects.toMatchObject({ problemCode: 'roster_not_disputable' })
    const v2 = await card.submitMatchRoster(
      t.db,
      admin(B),
      match,
      { entries: entries(B, {}, 7) },
      at(206),
    )
    expect(v2.rosters.find((r) => r.ours)).toMatchObject({ status: 'submitted', version: 2 })
    await expect(
      card.answerOpponentRoster(t.db, admin(A), match, { action: 'confirm', version: 1 }, at(207)),
    ).rejects.toMatchObject({ problemCode: 'roster_version_changed' })
    await card.answerOpponentRoster(
      t.db,
      admin(A),
      match,
      { action: 'confirm', version: 2 },
      at(207),
    )
    await expect(
      card.submitMatchRoster(t.db, admin(B), match, { entries: entries(B) }, at(207)),
    ).rejects.toMatchObject({ problemCode: 'roster_already_confirmed' })
    // One confirmed roster: no invites yet.
    const none = await t.raw
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.code, 'player.rating_invite'))
    expect(none).toHaveLength(0)

    const done = await card.answerOpponentRoster(
      t.db,
      admin(B),
      match,
      { action: 'confirm', version: 1 },
      at(208),
    )
    expect(done.confirmedAt).toBe(at(208).toISOString())
    expect(done.ratingClosesAt).toBe(at(208 + 72).toISOString())
    const invites = await t.raw
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.code, 'player.rating_invite'))
    // 5 played for A (one no-show), 7 for B.
    expect(invites).toHaveLength(12)
    expect(
      invites.every((e) => e.audienceClubIds.includes(A.id) && e.audienceClubIds.includes(B.id)),
    ).toBe(true)
  })

  test('the stats job projects reputations and skills once', async () => {
    const r = await drain(209)
    expect(r.matchesApplied).toBe(1)
    expect(r.players).toBeGreaterThanOrEqual(13)
    const a0 = await card.getOwnPlayerCard(t.db, me(A.players[0]!))
    expect(a0.reputation).toMatchObject({ matchesPlayed: 1, noShows: 0 })
    expect(a0.level).toMatchObject({ provisional: true, ratedMatches: 1, public: false })
    expect(a0.level!.mu).toBeGreaterThan(25)
    const b0 = await card.getOwnPlayerCard(t.db, me(B.players[0]!))
    expect(b0.level!.mu).toBeLessThan(25)
    const a5 = await card.getOwnPlayerCard(t.db, me(A.players[5]!))
    expect(a5.reputation).toMatchObject({ matchesPlayed: 0, noShows: 1, showUpRate: 0 })
    expect(a5.level).toBeNull()
    // Nothing left: a second run changes nothing.
    const again = await drain(210)
    expect(again).toMatchObject({ matchesApplied: 0, players: 0, rostersAutoConfirmed: 0 })
    expect(await t.raw.select().from(playerSkillMatches)).toHaveLength(1)
  })

  test('a disputed roster may still be confirmed as it stands', async () => {
    const m4 = await playedMatch(B, C, 700)
    await card.submitMatchRoster(t.db, admin(B), m4, { entries: entries(B) }, at(703))
    await card.answerOpponentRoster(
      t.db,
      admin(C),
      m4,
      { action: 'dispute', version: 1, reason: 'other' },
      at(704),
    )
    const v = await card.answerOpponentRoster(
      t.db,
      admin(C),
      m4,
      { action: 'confirm', version: 1 },
      at(705),
    )
    expect(v.rosters.find((r) => !r.ours)).toMatchObject({
      status: 'confirmed',
      disputeReason: null,
      confirmedBy: 'opponent',
    })
  })

  test('an undisputed roster confirms itself after 48 hours', async () => {
    const m3 = await playedMatch(A, C, 800)
    // Earlier tests left rosters due; confirm them first so the counts below are this match's.
    await card.runPlayerStatsRefresh(t.db, at(802))
    await card.submitMatchRoster(t.db, admin(A), m3, { entries: entries(A) }, at(803))
    expect(await card.runPlayerStatsRefresh(t.db, at(803 + 47))).toMatchObject({
      rostersAutoConfirmed: 0,
    })
    const r = await card.runPlayerStatsRefresh(t.db, at(803 + 48))
    expect(r.rostersAutoConfirmed).toBe(1)
    const [row] = await t.raw
      .select()
      .from(matchRosters)
      .where(and(eq(matchRosters.matchId, m3), eq(matchRosters.side, 'host')))
    expect(row).toMatchObject({ status: 'confirmed', confirmedBy: 'auto', confirmedByUser: null })
    // A request in the meantime applies it too (here: nothing more is due).
    const view = await card.getMatchRosters(t.db, admin(C), m3, at(900))
    expect(view.rosters[0]!.status).toBe('confirmed')
    expect(view.confirmedAt).toBeNull()
  })
})

describe('peer ratings', () => {
  let match: string
  const rate = (rater: Club, i: number, entryId: string, scores: object, hour: number) =>
    card.ratePlayer(t.db, member(rater, i), match, entryId, scores, at(hour))

  beforeAll(async () => {
    match = await playedMatch(B, C, 1000)
  })

  test('closed until both rosters are confirmed', async () => {
    const view = await card.getMatchPlayerRatings(t.db, member(B, 1), match, at(1003))
    expect(view).toMatchObject({ open: false, closesAt: null, rateable: [] })
    await card.submitMatchRoster(t.db, admin(B), match, { entries: entries(B) }, at(1003))
    const e = await entryOf(match, B.players[2]!)
    await expect(rate(C, 1, e.id, { pace: 4 }, 1003)).rejects.toMatchObject({
      problemCode: 'rosters_not_confirmed',
    })
    await card.submitMatchRoster(
      t.db,
      admin(C),
      match,
      { entries: entries(C, { 6: 'late_cancel' }, 7) },
      at(1003),
    )
    await card.answerOpponentRoster(
      t.db,
      admin(B),
      match,
      { action: 'confirm', version: 1 },
      at(1004),
    )
    await card.answerOpponentRoster(
      t.db,
      admin(C),
      match,
      { action: 'confirm', version: 1 },
      at(1004),
    )
  })

  test('who may be rated, caps, edits replace', async () => {
    const view = await card.getMatchPlayerRatings(t.db, member(C, 1), match, at(1005))
    expect(view).toMatchObject({ open: true, opponentsLeft: 3, teammatesLeft: 3, given: [] })
    // 6 opponents and 5 played teammates (the late cancel is not rateable), never oneself.
    expect(view.rateable.filter((r) => r.relation === 'opponent')).toHaveLength(6)
    expect(view.rateable.filter((r) => r.relation === 'teammate')).toHaveLength(5)
    const [o1, o2, o3, o4] = await Promise.all(
      [1, 2, 3, 4].map((i) => entryOf(match, B.players[i]!)),
    )
    await rate(C, 1, o1!.id, { pace: 5, passing: 4 }, 1005)
    await rate(C, 1, o2!.id, { pace: 3 }, 1005)
    await rate(C, 1, o3!.id, { stamina: 2 }, 1005)
    await expect(rate(C, 1, o4!.id, { pace: 3 }, 1005)).rejects.toMatchObject({
      problemCode: 'rating_cap_reached',
    })
    // Editing a rated player is not a new one.
    const edited = await rate(C, 1, o1!.id, { pace: 4 }, 1006)
    expect(edited).toMatchObject({ pace: 4, passing: null, relation: 'opponent' })
    const after = await card.getMatchPlayerRatings(t.db, member(C, 1), match, at(1006))
    expect(after.opponentsLeft).toBe(0)
    expect(after.given).toHaveLength(3)
    const self = await entryOf(match, C.players[1]!)
    await expect(rate(C, 1, self.id, { pace: 5 }, 1006)).rejects.toMatchObject({
      problemCode: 'cannot_rate_self',
    })
    const late = await entryOf(match, C.players[6]!)
    await expect(rate(C, 2, late.id, { pace: 5 }, 1006)).rejects.toMatchObject({
      problemCode: 'not_a_confirmed_participant',
    })
    await expect(
      card.ratePlayer(t.db, member(C, 6), match, o4!.id, { pace: 3 }, at(1006)),
    ).rejects.toMatchObject({ problemCode: 'not_a_confirmed_participant' })
    // Teammates have their own cap.
    const mate = await entryOf(match, C.players[2]!)
    expect(await rate(C, 1, mate.id, { defending: 4 }, 1006)).toMatchObject({
      relation: 'teammate',
    })
    await expect(rate(C, 1, o1!.id, { pace: 4 }, 1004 + 72 + 0.01)).rejects.toMatchObject({
      problemCode: 'rating_window_closed',
    })
  })

  test('raters stay anonymous: a rating is readable by its rater only', async () => {
    const rated = B.players[1]!
    const view = await card.getMatchPlayerRatings(t.db, member(B, 1), match, at(1007))
    expect(view.given).toEqual([])
    const visible = await withClub(t.db, member(B, 1), (tx) =>
      tx.select().from(playerRatings).where(eq(playerRatings.rateeUserId, rated)),
    )
    expect(visible).toEqual([])
    const own = await withClub(t.db, member(C, 1), (tx) => tx.select().from(playerRatings))
    expect(own.length).toBe(4)
    expect(own.every((r) => r.raterUserId === C.players[1])).toBe(true)
  })

  test('duplicate ratings in parallel leave one row', async () => {
    const target = await entryOf(match, B.players[5]!)
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5].map((s) => rate(C, 3, target.id, { pace: s }, 1008)),
    )
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
    const rows = await t.raw
      .select()
      .from(playerRatings)
      .where(and(eq(playerRatings.matchId, match), eq(playerRatings.raterUserId, C.players[3]!)))
    expect(rows).toHaveLength(1)
  })

  test('parallel ratings of different players respect the cap', async () => {
    // One rating first, so later tests know who C4 rated; then four race for two places
    // (which two win depends on the server's scheduling, not on the order sent).
    await rate(C, 4, (await entryOf(match, B.players[1]!)).id, { pace: 4 }, 1008)
    const targets = await Promise.all([0, 2, 3, 4].map((i) => entryOf(match, B.players[i]!)))
    const results = await Promise.allSettled(
      targets.map((e) => rate(C, 4, e.id, { pace: 4 }, 1008)),
    )
    const ok = results.filter((r) => r.status === 'fulfilled')
    const refused = results.filter(
      (r) =>
        r.status === 'rejected' &&
        (r.reason as { problemCode?: string }).problemCode === 'rating_cap_reached',
    )
    expect(ok).toHaveLength(2)
    expect(refused).toHaveLength(2)
    const rows = await t.raw
      .select()
      .from(playerRatings)
      .where(and(eq(playerRatings.matchId, match), eq(playerRatings.raterUserId, C.players[4]!)))
    expect(rows).toHaveLength(3)
  })

  test('ratings feed attribute values the player sees, not the public', async () => {
    const r = await drain(1010)
    expect(r.attributes).toBeGreaterThan(0)
    const own = await card.getOwnPlayerCard(t.db, me(B.players[1]!))
    const pace = own.attributes.find((a) => a.attribute === 'pace')!
    // Two raters: counted, but no value until three people rated it.
    expect(pace).toMatchObject({ ratings: 2, value: null, established: false, public: false })
  })
})

describe('fair-play reports', () => {
  let match: string
  let reportId: string

  beforeAll(async () => {
    match = await playedMatch(A, B, 1200)
    await confirmedRosters(match, A, B, 1203)
  })

  test('filed by the opposing admin against a participant, once', async () => {
    const target = await entryOf(match, A.players[2]!)
    const own = await entryOf(match, B.players[2]!)
    await expect(
      card.fileConductReport(
        t.db,
        member(B, 1),
        match,
        { entryId: target.id, reason: 'cheating' },
        at(1204),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      card.fileConductReport(
        t.db,
        admin(B),
        match,
        { entryId: own.id, reason: 'cheating' },
        at(1204),
      ),
    ).rejects.toMatchObject({ problemCode: 'cannot_report_own_player' })
    await expect(
      card.fileConductReport(
        t.db,
        admin(B),
        match,
        { entryId: target.id, reason: 'cheating' },
        at(1201.5 + 7 * 24 + 1),
      ),
    ).rejects.toMatchObject({ problemCode: 'report_window_closed' })
    const v = await card.fileConductReport(
      t.db,
      admin(B),
      match,
      { entryId: target.id, reason: 'violent_conduct' },
      at(1204),
    )
    expect(v).toMatchObject({ status: 'open', byUs: true, reason: 'violent_conduct' })
    reportId = v.id
    await expect(
      card.fileConductReport(
        t.db,
        admin(B),
        match,
        { entryId: target.id, reason: 'cheating' },
        at(1205),
      ),
    ).rejects.toMatchObject({ problemCode: 'already_reported' })
    const list = await card.listConductReports(t.db, member(A, 1), match, at(1205))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ byUs: false, entryId: target.id })
  })

  test('the reported club accepts; only it may; an operator decides the rest', async () => {
    await expect(
      card.acceptConductReport(t.db, admin(B), reportId, at(1206)),
    ).rejects.toMatchObject({
      problemCode: 'not_reported_club',
    })
    expect(await card.acceptConductReport(t.db, admin(A), reportId, at(1206))).toMatchObject({
      status: 'upheld',
      resolvedBy: 'club',
    })
    await expect(
      card.acceptConductReport(t.db, admin(A), reportId, at(1207)),
    ).rejects.toMatchObject({
      problemCode: 'report_not_open',
    })
    await drain(1208)
    const own = await card.getOwnPlayerCard(t.db, me(A.players[2]!))
    expect(own.reputation.fairPlayReportsUpheld).toBe(1)

    const other = await card.fileConductReport(
      t.db,
      admin(A),
      match,
      { entryId: (await entryOf(match, B.players[3]!)).id, reason: 'abusive_language' },
      at(1206),
    )
    const op = { kind: 'operator' as const, id: 'ops-1' }
    expect(
      await card.operatorResolveConductReport(
        t.db,
        op,
        other.id,
        { decision: 'rejected' },
        at(1207),
      ),
    ).toEqual({ id: other.id, status: 'rejected' })
    await expect(
      card.operatorResolveConductReport(t.db, op, other.id, { decision: 'upheld' }, at(1207)),
    ).rejects.toMatchObject({ problemCode: 'report_not_open' })
    await expect(
      card.operatorResolveConductReport(t.db, op, '01938a2b-0000-7000-8000-000000000000', {
        decision: 'upheld',
      }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('public card and its walls', () => {
  test('strengths and band reach the public card only when flagged public', async () => {
    const u = B.players[6]!
    // Rows forced below are put back at the end (the rebuild test compares with facts).
    const savedStats = await t.raw
      .select()
      .from(playerAttributeStats)
      .where(eq(playerAttributeStats.userId, u))
    const [savedSkill] = await t.raw
      .select()
      .from(playerSkillRatings)
      .where(eq(playerSkillRatings.userId, u))
    const { shareSlug } = await card.setCardVisibility(
      t.db,
      me(u),
      { visibility: 'public' },
      at(1300),
    )
    const stat = (attribute: 'pace' | 'shooting' | 'defending', mean: number, pub: boolean) => ({
      userId: u,
      attribute,
      mean,
      weight: 9,
      ratings: 12,
      raters: 10,
      teams: 4,
      established: true,
      publicStrength: pub,
      updatedAt: at(1300),
    })
    await t.raw.delete(playerAttributeStats).where(eq(playerAttributeStats.userId, u))
    await t.raw
      .insert(playerAttributeStats)
      .values([
        stat('pace', 4.6, true),
        stat('shooting', 3.2, false),
        stat('defending', 1.8, false),
      ])
    await t.raw
      .insert(playerSkillRatings)
      .values({
        userId: u,
        mu: 33,
        sigma: 3,
        ratedMatches: 20,
        lastRatedAt: at(1300),
        provincePercentile: 0.9,
        bandPublic: false,
        updatedAt: at(1300),
      })
      .onConflictDoUpdate({
        target: playerSkillRatings.userId,
        set: { mu: 33, sigma: 3, bandPublic: false, provincePercentile: 0.9 },
      })
    const pub = await card.getPublicPlayerCard(t.db, shareSlug!, at(1300))
    expect(pub.strengths).toEqual([{ attribute: 'pace', value: 4.6, ratings: 12, teams: 4 }])
    expect(pub.level).toBeNull()
    // The reader cannot see the weak rows at all (RLS), not only the view filter.
    const { withCardSlug } = await import('../src/player-card/repository/tx')
    const rows = await withCardSlug(t.db, shareSlug!, (tx) =>
      tx.select().from(playerAttributeStats),
    )
    expect(rows.map((r) => r.attribute)).toEqual(['pace'])
    const skill = await withCardSlug(t.db, shareSlug!, (tx) => tx.select().from(playerSkillRatings))
    expect(skill).toEqual([])
    await t.raw
      .update(playerSkillRatings)
      .set({ bandPublic: true })
      .where(eq(playerSkillRatings.userId, u))
    expect((await card.getPublicPlayerCard(t.db, shareSlug!, at(1300))).level).toEqual({ band: 5 })
    // Its owner sees everything.
    const own = await card.getOwnPlayerCard(t.db, me(u))
    expect(own.attributes.find((a) => a.attribute === 'defending')!.value).toBe(1.8)

    await t.raw.delete(playerAttributeStats).where(eq(playerAttributeStats.userId, u))
    if (savedStats.length > 0) await t.raw.insert(playerAttributeStats).values(savedStats)
    await t.raw.delete(playerSkillRatings).where(eq(playerSkillRatings.userId, u))
    if (savedSkill) await t.raw.insert(playerSkillRatings).values(savedSkill)
  })

  test('the directory: clubmates and co-participants only', async () => {
    const outsider = await seedUser(t, 'Outsider')
    const outClub = await seedClub(t, 'Outsider FC', outsider)
    const target = A.players[1]!
    const read = (ctx: ReturnType<typeof ctxOf>) =>
      withClub(t.db, ctx, (tx) =>
        tx.select().from(playerDirectory).where(eq(playerDirectory.userId, target)),
      )
    expect(await read(ctxOf(outClub, outsider, 'admin'))).toEqual([])
    expect(await read(member(A, 3))).toHaveLength(1)
    expect(await read(member(B, 3))).toHaveLength(1) // played each other
    const profiles = await withUser(t.db, me(outsider), (tx) => tx.select().from(playerProfiles))
    expect(profiles).toEqual([])
  })

  test('grants: the app role cannot read queues, residuals or the skill log, nor write projections', async () => {
    const probe = (q: ReturnType<typeof sql>) => withClub(t.db, member(A, 1), (tx) => tx.execute(q))
    await denied(probe(sql`select * from player_stats_queue`), 'app reads the queue')
    await denied(probe(sql`select * from player_rating_residuals`), 'app reads residuals')
    await denied(probe(sql`select * from player_skill_matches`), 'app reads the skill log')
    await denied(
      probe(sql`update player_skill_ratings set mu = 50 where user_id = ${A.players[1]}`),
      'app writes skills',
    )
    await denied(probe(sql`delete from player_ratings`), 'app deletes ratings')
    await denied(probe(sql`delete from player_consent_events`), 'app deletes consents')
    // The stats role reads only the columns it needs of other domains.
    const stats = (q: ReturnType<typeof sql>) => withPlayerStats(t.db, (tx) => tx.execute(q))
    await denied(stats(sql`select email from users limit 1`), 'stats reads emails')
    await denied(stats(sql`select share_token from match_posts limit 1`), 'stats reads tokens')
    await denied(stats(sql`select * from club_members limit 1`), 'stats reads members')
  })

  test('another club cannot reach a match it is not part of', async () => {
    const match = await playedMatch(A, B, 1400)
    await confirmedRosters(match, A, B, 1403)
    const e = await entryOf(match, A.players[1]!)
    const report = await card.fileConductReport(
      t.db,
      admin(B),
      match,
      { entryId: e.id, reason: 'cheating' },
      at(1404),
    )
    const outsider = admin(C)
    const calls: [string, () => Promise<unknown>][] = [
      ['getMatchRosters', () => card.getMatchRosters(t.db, outsider, match, at(1404))],
      [
        'submitMatchRoster',
        () => card.submitMatchRoster(t.db, outsider, match, { entries: entries(C) }, at(1404)),
      ],
      [
        'answerOpponentRoster',
        () =>
          card.answerOpponentRoster(
            t.db,
            outsider,
            match,
            { action: 'confirm', version: 1 },
            at(1404),
          ),
      ],
      ['getMatchPlayerRatings', () => card.getMatchPlayerRatings(t.db, outsider, match, at(1404))],
      ['ratePlayer', () => card.ratePlayer(t.db, outsider, match, e.id, { pace: 5 }, at(1404))],
      ['listConductReports', () => card.listConductReports(t.db, outsider, match, at(1404))],
      [
        'fileConductReport',
        () =>
          card.fileConductReport(
            t.db,
            outsider,
            match,
            { entryId: e.id, reason: 'cheating' },
            at(1404),
          ),
      ],
      ['acceptConductReport', () => card.acceptConductReport(t.db, outsider, report.id, at(1404))],
    ]
    for (const [name, call] of calls)
      await expect(call(), name).rejects.toMatchObject({ code: 'not_found' })
    // Nothing of A or B changed.
    const [r] = await t.raw
      .select()
      .from(playerRatings)
      .where(eq(playerRatings.rateeUserId, A.players[1]!))
      .limit(1)
    expect(r?.raterClubId ?? null).not.toBe(C.id)
  })
})

describe('rebuild and erasure', () => {
  test('a rebuild from facts gives the incremental numbers', async () => {
    await drain(1500)
    const before = await snapshot()
    const r = await card.rebuildPlayerStats(t.db, at(1500))
    expect(r.matches).toBeGreaterThan(0)
    const after = await snapshot()
    for (const k of ['reputations', 'skills', 'attributes'] as const) {
      const extra = after[k].filter((x) => !before[k].includes(x))
      const missing = before[k].filter((x) => !after[k].includes(x))
      expect({ k, extra, missing }).toEqual({ k, extra: [], missing: [] })
    }
  })

  test('export holds everything about the player and nothing about raters', async () => {
    const u = C.players[1]!
    await savePlayerPreferences(t.db, me(u), { sports: ['tennis'], suitLevel: 2, figure: 4 })
    const token = `phone-of-the-export:${'x'.repeat(40)}`
    await registerDevice(t.db, me(u), { platform: 'ios', token, locale: 'vi' }, at(1590))
    const data = await card.exportPlayerData(t.db, me(u), at(1600))
    const seen = at(1590).toISOString()
    expect(data.devices).toEqual([
      { platform: 'ios', locale: 'vi', createdAt: seen, lastSeenAt: seen },
    ])
    expect(JSON.stringify(data)).not.toContain(token)
    expect(data.profile.displayName).toBeTruthy()
    expect(data.consents.map((c) => c.action)).toEqual(['granted'])
    expect(data.preferences).toMatchObject({ sports: ['tennis'], suitLevel: 2, figure: 4 })
    expect(data.ratingsGiven).toHaveLength(4)
    expect(data.ratingsGiven.every((g) => g.rateeDisplayName)).toBe(true)
    expect(data.matches.length).toBeGreaterThan(0)
    const json = JSON.stringify(data)
    for (const other of [...B.players, ...A.players]) expect(json).not.toContain(other)
    // A card with nothing behind it yet.
    const fresh = await seedUser(t, 'FreshCard')
    await card.upsertPlayerProfile(t.db, me(fresh), profileInput('Fresh'), at(1600))
    const empty = await card.exportPlayerData(t.db, me(fresh), at(1600))
    expect(empty).toMatchObject({ matches: [], ratingsGiven: [], conductReportsUpheld: 0 })
    expect(empty.card.level).toBeNull()
    expect(empty.preferences).toBeNull()
    expect(empty.card.reputation.matchesPlayed).toBe(0)
  })

  test('deleting a card keeps the ratings it gave as anonymous totals', async () => {
    const u = C.players[1]!
    const ratee = B.players[1]!
    await drain(1600)
    const statBefore = await t.raw
      .select()
      .from(playerAttributeStats)
      .where(
        and(eq(playerAttributeStats.userId, ratee), eq(playerAttributeStats.attribute, 'pace')),
      )
    await card.deletePlayerProfile(t.db, me(u), at(1601))

    await expect(card.getOwnPlayerCard(t.db, me(u))).rejects.toMatchObject({
      problemCode: 'profile_required',
    })
    const left = await t.raw
      .select()
      .from(playerRatings)
      .where(sql`${playerRatings.raterUserId} = ${u} or ${playerRatings.rateeUserId} = ${u}`)
    expect(left).toEqual([])
    const residual = await t.raw
      .select()
      .from(playerRatingResiduals)
      .where(eq(playerRatingResiduals.rateeUserId, ratee))
    expect(residual.find((r) => r.attribute === 'pace')).toMatchObject({ ratings: 1, raters: 1 })
    expect(residual.find((r) => r.attribute === 'pace')!.raterClubIds).toEqual([C.id])
    const statAfter = await t.raw
      .select()
      .from(playerAttributeStats)
      .where(
        and(eq(playerAttributeStats.userId, ratee), eq(playerAttributeStats.attribute, 'pace')),
      )
    expect(statAfter[0]!.ratings).toBe(statBefore[0]!.ratings)
    expect(statAfter[0]!.raters).toBe(statBefore[0]!.raters)
    expect(statAfter[0]!.mean).toBeCloseTo(statBefore[0]!.mean, 1)
    // The club's records keep the match, not the person.
    const entriesLeft = await t.raw
      .select()
      .from(matchRosterEntries)
      .where(eq(matchRosterEntries.userId, u))
    expect(entriesLeft).toEqual([])
    const consents = await t.raw
      .select()
      .from(playerConsentEvents)
      .where(eq(playerConsentEvents.userId, u))
    expect(consents.map((c) => c.action)).toEqual(['granted', 'withdrawn'])
    for (const table of [playerDirectory, playerReputations, playerSkillRatings])
      expect(await t.raw.select().from(table).where(eq(table.userId, u))).toEqual([])
    expect(
      await t.raw.select().from(playerStatsQueue).where(eq(playerStatsQueue.subjectId, u)),
    ).toEqual([])
    await expect(card.deletePlayerProfile(t.db, me(u))).rejects.toMatchObject({
      problemCode: 'profile_required',
    })
    await expect(card.exportPlayerData(t.db, me(u))).rejects.toMatchObject({
      problemCode: 'profile_required',
    })
    // A rebuild after the erasure still counts the residuals.
    const before = await snapshot()
    await card.rebuildPlayerStats(t.db, at(1602))
    const after = await snapshot()
    expect(after.attributes).toEqual(before.attributes)
  })
})

describe('edge paths', () => {
  test('skill: only results both sides confirmed; draws; unknown or unplayed matches', async () => {
    await drain(1999)
    // Result reported by the host only and confirmed by the clock: no skill update.
    const auto = await playedMatch(A, C, 2000, false)
    await m.reportMatchResult(
      t.db,
      admin(A),
      auto,
      { outcome: 'played', hostScore: 1, guestScore: 0 },
      at(2002),
    )
    await confirmedRosters(auto, A, C, 2002 + 49)
    const [res] = await t.raw
      .execute(sql`select confirmed_by from match_results where match_id = ${auto}`)
      .then((r) => (r as unknown as { rows: { confirmed_by: string }[] }).rows)
    expect(res!.confirmed_by).toBe('auto')
    // A draw both sides confirmed.
    const draw = await playedMatch(B, C, 2100, false)
    const score = { outcome: 'played' as const, hostScore: 2, guestScore: 2 }
    await m.reportMatchResult(t.db, admin(B), draw, score, at(2102))
    await m.reportMatchResult(t.db, admin(C), draw, score, at(2102))
    await confirmedRosters(draw, B, C, 2103)
    // Queue items for an unplayed match and a user without a card.
    const open = await playedMatch(A, B, 2200, false)
    const stranger = await seedUser(t, 'NoCard')
    await t.raw.insert(playerStatsQueue).values([
      { kind: 'match', subjectId: open },
      { kind: 'player', subjectId: stranger },
    ])
    const r = await drain(2104)
    expect(r).toMatchObject({ matchesApplied: 1, matchesNotEligible: 2 })
    expect(
      await t.raw.select().from(playerReputations).where(eq(playerReputations.userId, stranger)),
    ).toEqual([])
    const logged = await t.raw.select().from(playerSkillMatches)
    expect(logged.map((l) => l.matchId)).toContain(draw)
    expect(logged.map((l) => l.matchId)).not.toContain(auto)
  })

  test('skill: out of order, without card holders, applied once', async () => {
    const newer = await playedMatch(B, C, 2600)
    const older = await playedMatch(B, C, 2550)
    await confirmedRosters(newer, B, C, 2603)
    await drain(2604)
    const u = B.players[0]!
    const [afterNewer] = await t.raw
      .select()
      .from(playerSkillRatings)
      .where(eq(playerSkillRatings.userId, u))
    await confirmedRosters(older, B, C, 2605)
    await drain(2606)
    const [afterOlder] = await t.raw
      .select()
      .from(playerSkillRatings)
      .where(eq(playerSkillRatings.userId, u))
    expect(afterOlder!.ratedMatches).toBe(afterNewer!.ratedMatches + 1)
    expect(afterOlder!.lastRatedAt).toEqual(at(2600))
    // A replayed queue item changes nothing.
    await t.raw.insert(playerStatsQueue).values({ kind: 'match', subjectId: newer })
    expect(await drain(2607)).toMatchObject({ matchesApplied: 0, matchesNotEligible: 0 })
    // Two clubs without a single card: the match is applied, nothing is stored.
    const D = await club('Delta', '40004000', 5)
    const E = await club('Echo', '50005000', 5)
    const bare = await playedMatch(D, E, 2700)
    await card.submitMatchRoster(t.db, admin(D), bare, { entries: entries(D, {}, 5) }, at(2703))
    await card.submitMatchRoster(t.db, admin(E), bare, { entries: entries(E, {}, 5) }, at(2703))
    for (const c of [D, E])
      await card.answerOpponentRoster(
        t.db,
        admin(c),
        bare,
        { action: 'confirm', version: 1 },
        at(2703),
      )
    expect(await drain(2704)).toMatchObject({ matchesApplied: 1, players: 0 })
    const stored = await t.raw
      .select()
      .from(playerSkillRatings)
      .where(sql`${playerSkillRatings.userId} in ${[...D.players, ...E.players]}`)
    expect(stored).toEqual([])
  })

  test('ratings and reports: unknown entries, unconfirmed sides, absentees, erased players', async () => {
    const mm = await playedMatch(A, B, 2300)
    await card.submitMatchRoster(
      t.db,
      admin(A),
      mm,
      { entries: entries(A, { 5: 'no_show' }) },
      at(2303),
    )
    const target = await entryOf(mm, A.players[1]!)
    // Only A's roster is in, and B has not confirmed it.
    await expect(
      card.fileConductReport(
        t.db,
        admin(B),
        mm,
        { entryId: target.id, reason: 'cheating' },
        at(2303),
      ),
    ).rejects.toMatchObject({ problemCode: 'rosters_not_confirmed' })
    await card.submitMatchRoster(t.db, admin(B), mm, { entries: entries(B) }, at(2303))
    for (const c of [A, B])
      await card.answerOpponentRoster(
        t.db,
        admin(c),
        mm,
        { action: 'confirm', version: 1 },
        at(2304),
      )
    const absent = await entryOf(mm, A.players[5]!)
    await expect(
      card.fileConductReport(
        t.db,
        admin(B),
        mm,
        { entryId: absent.id, reason: 'cheating' },
        at(2305),
      ),
    ).rejects.toMatchObject({ problemCode: 'not_a_confirmed_participant' })
    await expect(
      card.fileConductReport(
        t.db,
        admin(B),
        mm,
        { entryId: '01938a2b-0000-7000-8000-000000000001', reason: 'cheating' },
        at(2305),
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      card.ratePlayer(
        t.db,
        member(B, 1),
        mm,
        '01938a2b-0000-7000-8000-000000000001',
        { pace: 3 },
        at(2305),
      ),
    ).rejects.toMatchObject({ problemCode: 'not_a_confirmed_participant' })
    await expect(
      card.ratePlayer(t.db, member(B, 1), mm, absent.id, { pace: 3 }, at(2305)),
    ).rejects.toMatchObject({ problemCode: 'not_a_confirmed_participant' })
    // A club member who did not play sees nothing to rate.
    const outsider = await card.getMatchPlayerRatings(t.db, member(A, 6), mm, at(2305))
    expect(outsider).toMatchObject({ open: false, rateable: [], given: [] })
    // An erased player stays on the roster without a person: nothing to rate.
    await card.deletePlayerProfile(t.db, me(A.players[4]!), at(2305))
    const erased = (
      await t.raw
        .select()
        .from(matchRosterEntries)
        .where(and(eq(matchRosterEntries.matchId, mm), sql`${matchRosterEntries.userId} is null`))
    )[0]!
    await expect(
      card.ratePlayer(t.db, member(B, 1), mm, erased.id, { pace: 3 }, at(2305)),
    ).rejects.toMatchObject({ problemCode: 'player_not_rateable' })
    const view = await card.getMatchRosters(t.db, admin(A), mm, at(2305))
    expect(
      view.rosters
        .find((r) => r.ours)!
        .entries.some((e) => e.userId === null && e.displayName === null),
    ).toBe(true)
  })

  test('erasure folds into an existing residual', async () => {
    // C1 (already erased) and C4 both rated B1's pace in the ratings match.
    const ratee = B.players[1]!
    const [before] = await t.raw
      .select()
      .from(playerRatingResiduals)
      .where(
        and(
          eq(playerRatingResiduals.rateeUserId, ratee),
          eq(playerRatingResiduals.attribute, 'pace'),
        ),
      )
    await card.deletePlayerProfile(t.db, me(C.players[4]!), at(2400))
    const [after] = await t.raw
      .select()
      .from(playerRatingResiduals)
      .where(
        and(
          eq(playerRatingResiduals.rateeUserId, ratee),
          eq(playerRatingResiduals.attribute, 'pace'),
        ),
      )
    expect(after!.raters).toBe(before!.raters + 1)
    expect(after!.ratings).toBe(before!.ratings + 1)
    expect(after!.weight).toBeGreaterThan(before!.weight)
  })

  test('percentiles: the top 40% of established, active players in a province show a band', async () => {
    const pool: string[] = []
    for (let i = 0; i < 12; i++) {
      const u = await seedUser(t, `Pool${i}`)
      await card.upsertPlayerProfile(
        t.db,
        me(u),
        profileInput(`Pool ${i}`, { homeProvince: 'hue' }),
        at(2500),
      )
      await t.raw.insert(playerSkillRatings).values({
        userId: u,
        mu: 20 + i,
        sigma: 3,
        ratedMatches: 30,
        lastRatedAt: at(2490),
        updatedAt: at(2490),
      })
      pool.push(u)
    }
    const r = await card.runPlayerStatsRefresh(t.db, at(2500))
    expect(r.percentilesChanged).toBeGreaterThanOrEqual(12)
    const rows = await t.raw
      .select()
      .from(playerSkillRatings)
      .where(sql`${playerSkillRatings.userId} in ${pool}`)
    const shown = rows
      .filter((x) => x.bandPublic)
      .map((x) => pool.indexOf(x.userId))
      .sort((a, b) => a - b)
    expect(shown).toEqual([7, 8, 9, 10, 11])
    // Unchanged on a second run; inactive players drop out after the activity window.
    expect((await card.runPlayerStatsRefresh(t.db, at(2501))).percentilesChanged).toBe(0)
    const later = await card.runPlayerStatsRefresh(t.db, at(2490 + 181 * 24))
    expect(later.percentilesChanged).toBeGreaterThan(0)
    const gone = await t.raw
      .select()
      .from(playerSkillRatings)
      .where(sql`${playerSkillRatings.userId} in ${pool}`)
    expect(gone.every((x) => !x.bandPublic && x.provincePercentile === null)).toBe(true)
  })
})
