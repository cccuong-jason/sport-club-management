/**
 * Games individual players join (ADR 0053): joining, the waitlist and its move-up offers,
 * request mode, leaving (late leaves on the reliability record), organiser actions, payments
 * to the organiser, the scheduler sweep and the open feed. Isolation lives in
 * games-isolation.int.test.ts.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  acceptGamePlace,
  cancelGame,
  confirmGamePlace,
  createGame,
  getGame,
  issueOrganiserSepayKey,
  joinGame,
  leaveGame,
  listMyGames,
  lockGameLineup,
  markGameNoShow,
  receiveOrganiserPaymentWebhook,
  removeGamePlace,
  runGameSweep,
  searchOpenFeed,
  searchOpenGamePins,
  searchOpenGames,
  setGamePlacePaid,
  setOrganiserPaymentAccount,
  unlockGameLineup,
  updateGame,
} from '../src/games'
import { OpenFeedQuery, GamePinQuery, OpenGameQuery } from '@scm/contract'
import { playerProfiles } from '../src/db/player-card-schema'
import { dispatchOutbox } from '../src/notifications/repository/dispatch'
import { listMyNotifications } from '../src/repositories/notifications'
import { drainPlayerStatsQueue } from '../src/player-card/repository/stats'
import { createTestDb, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-06-01T01:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const here = { lat: 10.78, lng: 106.7 }

let org: string
let players: string[] = []
const u = (i: number) => ({ userId: players[i]! })
const me = () => ({ userId: org })

const game = (over: Record<string, unknown> = {}) => ({
  sport: 'badminton',
  format: 'open_session' as const,
  venueName: 'Hall 3',
  venueLocation: here,
  startsAt: at(48).toISOString(),
  endsAt: at(50).toISOString(),
  capacity: 4,
  ...over,
})

async function events(gameId: string) {
  const r = await t.raw.execute(
    sql`select code from domain_events where subject_id = ${gameId} order by occurred_at, id`,
  )
  return (r.rows as { code: string }[]).map((x) => x.code)
}

beforeAll(async () => {
  t = await createTestDb()
  org = await seedUser(t, 'Organiser')
  players = []
  for (let i = 0; i < 8; i++) players.push(await seedUser(t, `Player${i}`))
  await setOrganiserPaymentAccount(t.db, me(), {
    bankBin: '970436',
    accountNumber: '0011223344',
    accountName: 'ORGANISER',
  })
}, 120_000)

afterAll(async () => {
  await t?.close()
})

describe('instant join, waitlist and move-up', () => {
  test('places fill, then the waitlist; a leave offers the place to the first in line', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 2 }), T0)
    expect(g.viewerRole).toBe('organiser')
    expect(g.slotState).toBe('open')
    const a = await joinGame(t.db, u(0), g.id, {}, T0)
    expect(a.myPlace!.state).toBe('confirmed')
    expect(a.slotState).toBe('almost_full')
    const b = await joinGame(t.db, u(1), g.id, {}, T0)
    expect(b.slotState).toBe('full')
    const c = await joinGame(t.db, u(2), g.id, {}, T0)
    expect(c.myPlace).toMatchObject({ state: 'waitlisted', waitlistPosition: 1 })
    const d = await joinGame(t.db, u(3), g.id, {}, T0)
    expect(d.myPlace!.waitlistPosition).toBe(2)
    await expect(joinGame(t.db, u(0), g.id, {}, T0)).rejects.toMatchObject({
      problemCode: 'already_in_game',
    })

    // Leaving 47 h before kick-off is before the 24 h cut-off: not late.
    const left = await leaveGame(t.db, u(0), g.id, at(1))
    // A player still sees how their place ended, but no longer the line-up.
    expect(left.myPlace).toMatchObject({ state: 'left', late: false })
    expect(left.places).toEqual([])
    const offered = await getGame(t.db, u(2), g.id)
    expect(offered.myPlace!.state).toBe('offered')
    // More than 6 h before kick-off: 2 h to confirm.
    expect(offered.myPlace!.offerExpiresAt).toBe(at(3).toISOString())
    const confirmed = await confirmGamePlace(t.db, u(2), g.id, at(2))
    expect(confirmed.myPlace!.state).toBe('confirmed')
    expect(confirmed.places.map((p) => p.displayName).sort()).toEqual(['Player1', 'Player3'])
    expect(await events(g.id)).toEqual([
      'game.joined',
      'game.joined',
      'game.joined',
      'game.joined',
      'game.waitlist_moved_up',
      'game.joined',
    ])
  })

  test('an offer not confirmed in time lapses and passes to the next in line (sweep, idempotent)', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 2 }), T0)
    for (const i of [0, 1, 2, 3]) await joinGame(t.db, u(i), g.id, {}, T0)
    // 4 h before kick-off: the offer holds 30 minutes.
    const late = at(44)
    await leaveGame(t.db, u(1), g.id, late)
    const offered = await getGame(t.db, u(2), g.id)
    expect(offered.myPlace!.offerExpiresAt).toBe(
      new Date(late.getTime() + 30 * 60_000).toISOString(),
    )
    expect((await runGameSweep(t.db, { now: new Date(late.getTime() + 29 * 60_000) })).lapsed).toBe(
      0,
    )
    const after = new Date(late.getTime() + 31 * 60_000)
    const r = await runGameSweep(t.db, { now: after })
    expect(r).toMatchObject({ lapsed: 1, movedUp: 1 })
    expect((await runGameSweep(t.db, { now: after })).lapsed).toBe(0)
    expect((await getGame(t.db, u(2), g.id)).myPlace!.state).toBe('lapsed')
    const next = await getGame(t.db, u(3), g.id)
    expect(next.myPlace!.state).toBe('offered')
    await expect(confirmGamePlace(t.db, u(2), g.id, after)).rejects.toMatchObject({
      problemCode: 'no_offer',
    })
  })

  test('a late leave counts on the reliability record; the organiser can mark no-shows', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 3, leaveCutoffHours: 24 }), T0)
    for (const i of [4, 5, 6]) await joinGame(t.db, u(i), g.id, {}, T0)
    const left = await leaveGame(t.db, u(4), g.id, at(30))
    expect(left.myPlace).toMatchObject({ state: 'left', late: true })
    const view = await getGame(t.db, me(), g.id)
    const p5 = view.places.find((p) => p.displayName === 'Player5')!
    await expect(markGameNoShow(t.db, me(), g.id, p5.id, at(47))).rejects.toMatchObject({
      problemCode: 'game_not_started',
    })
    await markGameNoShow(t.db, me(), g.id, p5.id, at(49))
    // Reputations exist for players with a card (ADR 0039).
    for (const i of [4, 5, 6]) {
      await t.raw.insert(playerProfiles).values({
        userId: players[i]!,
        displayName: `Card ${i}`,
        positions: ['MID'],
        termsVersion: '1',
        consentedAt: T0,
      })
    }
    const r = await runGameSweep(t.db, { now: at(51) })
    expect(r.played).toBeGreaterThanOrEqual(1)
    expect((await getGame(t.db, me(), g.id)).status).toBe('played')
    await drainPlayerStatsQueue(t.db, { now: at(51) })
    const rep = await t.raw.execute(
      sql`select user_id, matches_played, no_shows, late_cancels from player_reputations
          where user_id in (${players[4]}, ${players[5]}, ${players[6]})`,
    )
    const by = new Map(
      (
        rep.rows as {
          user_id: string
          matches_played: number
          no_shows: number
          late_cancels: number
        }[]
      ).map((x) => [x.user_id, x]),
    )
    expect(by.get(players[4]!)).toMatchObject({ late_cancels: 1 })
    expect(by.get(players[5]!)).toMatchObject({ no_shows: 1 })
    expect(by.get(players[6]!)).toMatchObject({ matches_played: 1 })
  })
})

describe('request mode and organiser actions', () => {
  test('requests wait for the organiser, who accepts or declines', async () => {
    const g = await createGame(t.db, me(), game({ joinMode: 'request', capacity: 2 }), T0)
    const r0 = await joinGame(t.db, u(0), g.id, {}, T0)
    expect(r0.myPlace!.state).toBe('requested')
    expect(r0.taken).toBe(0)
    await joinGame(t.db, u(1), g.id, {}, T0)
    const mine = await listMyGames(t.db, me(), { now: T0 })
    expect(mine.items.find((i) => i.game.id === g.id)).toMatchObject({ pendingRequests: 2 })
    const view = await getGame(t.db, me(), g.id)
    const [p0, p1] = view.places
    await expect(acceptGamePlace(t.db, u(0), g.id, p0!.id, T0)).rejects.toMatchObject({
      problemCode: 'not_organiser',
    })
    const accepted = await acceptGamePlace(t.db, me(), g.id, p0!.id, T0)
    expect(accepted.places[0]!.state).toBe('confirmed')
    const declined = await removeGamePlace(t.db, me(), g.id, p1!.id, T0)
    expect(declined.places[1]!.state).toBe('declined')
    expect(await events(g.id)).toEqual([
      'game.joined',
      'game.joined',
      'game.request_accepted',
      'game.removed',
    ])
  })

  test('lock stops joins, unlock reopens; capacity cannot drop below the places taken', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 3 }), T0)
    for (const i of [0, 1, 2]) await joinGame(t.db, u(i), g.id, {}, T0)
    await expect(updateGame(t.db, me(), g.id, { capacity: 2 }, T0)).rejects.toMatchObject({
      problemCode: 'capacity_below_taken',
    })
    const locked = await lockGameLineup(t.db, me(), g.id, T0)
    expect(locked.slotState).toBe('locked')
    await expect(joinGame(t.db, u(3), g.id, {}, T0)).rejects.toMatchObject({
      problemCode: 'game_not_open',
    })
    await unlockGameLineup(t.db, me(), g.id, T0)
    const changed = await updateGame(
      t.db,
      me(),
      g.id,
      { startsAt: at(49).toISOString(), endsAt: at(51).toISOString() },
      T0,
    )
    expect(changed.startsAt).toBe(at(49).toISOString())
    const cancelled = await cancelGame(t.db, me(), g.id, { note: 'Rain' }, T0)
    expect(cancelled.slotState).toBe('cancelled')
    expect((await events(g.id)).slice(-2)).toEqual(['game.changed', 'game.cancelled'])
  })

  test('fill-in by position: a position is required and capped', async () => {
    const g = await createGame(
      t.db,
      me(),
      game({
        sport: 'football',
        format: 'fill_in',
        capacity: 2,
        positions: [
          { position: 'gk', count: 1 },
          { position: 'df', count: 1 },
        ],
      }),
      T0,
    )
    await expect(joinGame(t.db, u(0), g.id, {}, T0)).rejects.toMatchObject({
      problemCode: 'position_required',
    })
    await expect(joinGame(t.db, u(0), g.id, { position: 'fw' }, T0)).rejects.toMatchObject({
      problemCode: 'position_not_in_game',
    })
    expect((await joinGame(t.db, u(0), g.id, { position: 'gk' }, T0)).myPlace!.state).toBe(
      'confirmed',
    )
    expect((await joinGame(t.db, u(1), g.id, { position: 'gk' }, T0)).myPlace!.state).toBe(
      'waitlisted',
    )
    expect((await joinGame(t.db, u(2), g.id, { position: 'df' }, T0)).myPlace!.state).toBe(
      'confirmed',
    )
  })

  test('a club admin opens a game for the club', async () => {
    const admin = await seedUser(t, 'ClubAdmin')
    const club = await seedClub(t, 'Games FC', admin)
    const member = await seedUser(t, 'ClubMember')
    await seedMember(t, club, member)
    // Without the club's context the club is not there; a plain member may not post for it.
    await expect(
      createGame(t.db, { userId: admin }, game({ clubId: club }), T0),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      createGame(
        t.db,
        { clubId: club, userId: member, role: 'member' },
        game({ clubId: club }),
        T0,
      ),
    ).rejects.toMatchObject({ code: 'forbidden' })
    const g = await createGame(
      t.db,
      { clubId: club, userId: admin, role: 'admin' },
      game({ clubId: club }),
      T0,
    )
    expect(g.club).toMatchObject({ id: club, name: 'Games FC' })
  })
})

describe('payments to the organiser', () => {
  test('a priced game needs the organiser account; places carry a GP reference and a VietQR', async () => {
    const stranger = await seedUser(t, 'NoAccount')
    await expect(
      createGame(t.db, { userId: stranger }, game({ pricePerPerson: 60_000 }), T0),
    ).rejects.toMatchObject({ problemCode: 'payment_account_required' })
    const g = await createGame(t.db, me(), game({ pricePerPerson: 60_000 }), T0)
    const v = await joinGame(t.db, u(0), g.id, {}, T0)
    expect(v.myPlace).toMatchObject({ amountDue: 60_000, paid: false })
    expect(v.myPlace!.paymentRef).toMatch(/^GP[0-9A-Z]{9}$/)
    expect(v.myPlace!.vietQr).toContain('60000')
    const paid = await setGamePlacePaid(t.db, me(), g.id, v.myPlace!.id, true, T0)
    expect(paid.places[0]!.paid).toBe(true)
    await setGamePlacePaid(t.db, me(), g.id, v.myPlace!.id, false, T0)

    // The organiser's own SePay webhook marks the exact reference and amount paid.
    const key = (await issueOrganiserSepayKey(t.db, me())).apiKey
    const hook = (id: number, content: string, amount: number) =>
      JSON.stringify({
        id,
        gateway: 'VCB',
        transactionDate: '2027-06-01 10:00:00',
        accountNumber: '0011223344',
        code: null,
        content,
        transferType: 'in',
        transferAmount: amount,
        accumulated: 0,
        subAccount: null,
        referenceCode: `FT${id}`,
        description: content,
      })
    await expect(
      receiveOrganiserPaymentWebhook(t.db, org, 'Apikey wrong', hook(1, 'x', 1)),
    ).rejects.toMatchObject({ problemCode: 'webhook_unauthorized' })
    const wrong = await receiveOrganiserPaymentWebhook(
      t.db,
      org,
      `Apikey ${key}`,
      hook(2, `CK ${v.myPlace!.paymentRef}`, 50_000),
    )
    expect(wrong.matchStatus).toBe('unmatched')
    const ok = await receiveOrganiserPaymentWebhook(
      t.db,
      org,
      `Apikey ${key}`,
      hook(3, `CK ${v.myPlace!.paymentRef} cau long`, 60_000),
    )
    expect(ok).toEqual({ duplicate: false, matchStatus: 'matched', reason: null })
    expect(
      (await receiveOrganiserPaymentWebhook(t.db, org, `Apikey ${key}`, hook(3, 'again', 60_000)))
        .duplicate,
    ).toBe(true)
    expect((await getGame(t.db, u(0), g.id)).myPlace!.paid).toBe(true)
  })

  test('the sweep reminds unpaid players once, 24 h before kick-off', async () => {
    const g = await createGame(t.db, me(), game({ pricePerPerson: 50_000 }), T0)
    await joinGame(t.db, u(5), g.id, {}, T0)
    expect((await runGameSweep(t.db, { now: at(23) })).reminded).toBe(0)
    expect((await runGameSweep(t.db, { now: at(25) })).reminded).toBe(1)
    expect((await runGameSweep(t.db, { now: at(26) })).reminded).toBe(0)
    expect(await events(g.id)).toContain('game.payment_reminder')
  })
})

describe('notifications to people, without a club', () => {
  test('the organiser and players hear about their game; nobody else does', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 2 }), T0)
    await joinGame(t.db, u(0), g.id, {}, T0)
    await joinGame(t.db, u(2), g.id, {}, T0)
    await joinGame(t.db, u(1), g.id, {}, T0)
    await leaveGame(t.db, u(0), g.id, at(1))
    await cancelGame(t.db, me(), g.id, {}, at(2))
    // Dispatched while the move-up offer still holds (an expired offer is not worth telling).
    await dispatchOutbox(t.db, { now: at(2.5), limit: 1000 })
    const keys = async (who: { userId: string }) =>
      (await listMyNotifications(t.db, who, { limit: 100 })).items
        .filter((n) => n.params.gameId === g.id)
        .map((n) => n.messageKey)
        .sort()
    expect(await keys(me())).toEqual(['gameJoined', 'gameJoined', 'gameJoinedWaitlist'])
    // Player 1 was moved up, then the game was cancelled. Player 0 left first: the
    // cancellation reaches only the people still in the game.
    expect(await keys(u(1))).toEqual(['gameCancelled', 'gameWaitlistMovedUp'])
    expect(await keys(u(2))).toEqual(['gameCancelled'])
    expect(await keys(u(0))).toEqual([])
    expect(await keys(u(7))).toEqual([])
    // The same person's own notifications show in a club inbox too.
    const admin = await seedUser(t, 'InboxAdmin')
    const club = await seedClub(t, 'Inbox FC', admin)
    await seedMember(t, club, players[1]!)
    const inClub = await listMyNotifications(t.db, {
      clubId: club,
      userId: players[1]!,
      role: 'member',
    })
    expect(inClub.items.some((n) => n.params.gameId === g.id)).toBe(true)
    // ...but never someone else's.
    const other = await listMyNotifications(t.db, { clubId: club, userId: admin, role: 'admin' })
    expect(other.items.some((n) => n.params.gameId === g.id)).toBe(false)
  })
})

describe('concurrency', () => {
  test('parallel joins never take more places than the game has', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 3 }), T0)
    const results = await Promise.allSettled(
      players.map((_, i) => joinGame(t.db, u(i), g.id, {}, T0)),
    )
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
    const v = await getGame(t.db, me(), g.id)
    expect(v.places.filter((p) => p.state === 'confirmed')).toHaveLength(3)
    expect(v.places.filter((p) => p.state === 'waitlisted')).toHaveLength(players.length - 3)
    expect(v.taken).toBe(3)
    // Waitlist positions are 1..n with no gaps.
    expect(
      v.places
        .map((p) => p.waitlistPosition)
        .filter((n) => n !== null)
        .sort((a, b) => a! - b!),
    ).toEqual(Array.from({ length: players.length - 3 }, (_, i) => i + 1))
  })

  test('the same player joining twice at once holds one place', async () => {
    const g = await createGame(t.db, me(), game({ capacity: 4 }), T0)
    const r = await Promise.allSettled([
      joinGame(t.db, u(7), g.id, {}, T0),
      joinGame(t.db, u(7), g.id, {}, T0),
    ])
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    expect((await getGame(t.db, me(), g.id)).places).toHaveLength(1)
  })
})

describe('open feed and pins', () => {
  test('public open games appear in the feed and as pins; unlisted ones do not', async () => {
    const fresh = await createTestDb()
    try {
      const o = await seedUser(fresh, 'FeedOrg')
      const pub = await createGame(fresh.db, { userId: o }, game(), T0)
      await createGame(fresh.db, { userId: o }, game({ visibility: 'unlisted' }), T0)
      await createGame(
        fresh.db,
        { userId: o },
        game({ venueLocation: null, startsAt: at(60).toISOString(), endsAt: at(61).toISOString() }),
        T0,
      )
      const feed = await searchOpenFeed(fresh.db, null, OpenFeedQuery.parse({ ...here }), {
        now: T0,
      })
      expect(feed.items.map((i) => (i.kind === 'game' ? i.game.game.id : i.match.post.id))).toEqual(
        [pub.id],
      )
      const pins = await searchOpenGamePins(
        fresh.db,
        GamePinQuery.parse({ minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }),
        { now: T0 },
      )
      expect(pins.pins).toHaveLength(1)
      expect(pins.pins[0]).toMatchObject({
        count: 1,
        free: 1,
        next: { gameId: pub.id, placesLeft: 4 },
      })
      expect(pins.unplaced).toBe(1)
      // A full game at the same place still counts, but not among those with a free place.
      const full = await createGame(fresh.db, { userId: o }, game({ capacity: 2 }), T0)
      for (const name of ['Full1', 'Full2'])
        await joinGame(fresh.db, { userId: await seedUser(fresh, name) }, full.id, {}, T0)
      const both = await searchOpenGamePins(
        fresh.db,
        GamePinQuery.parse({ minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }),
        { now: T0 },
      )
      expect(both.pins).toHaveLength(1)
      expect(both.pins[0]).toMatchObject({ count: 2, free: 1 })
    } finally {
      await fresh.close()
    }
  })

  test("a player's bands keep the games whose level range meets them, in the list and the pins", async () => {
    const fresh = await createTestDb()
    try {
      const o = await seedUser(fresh, 'BandOrg')
      const mk = (h: number, levelMin: number, levelMax: number) =>
        createGame(
          fresh.db,
          { userId: o },
          game({
            startsAt: at(h).toISOString(),
            endsAt: at(h + 1).toISOString(),
            levelMin,
            levelMax,
          }),
          T0,
        )
      const easy = await mk(30, 1, 2)
      const middle = await mk(40, 2, 4)
      const hard = await mk(50, 5, 5)
      const box = { minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }
      const ids = async (q: { bandMin?: number; bandMax?: number }) => {
        const list = await searchOpenGames(fresh.db, OpenGameQuery.parse({ ...box, ...q }), {
          now: T0,
        })
        const pins = await searchOpenGamePins(fresh.db, GamePinQuery.parse({ ...box, ...q }), {
          now: T0,
        })
        expect(pins.pins.reduce((n, p) => n + p.count, 0)).toBe(list.items.length)
        return list.items.map((i) => i.game.id)
      }
      expect(await ids({})).toEqual([easy.id, middle.id, hard.id])
      expect(await ids({ bandMin: 2, bandMax: 2 })).toEqual([easy.id, middle.id])
      expect(await ids({ bandMin: 4, bandMax: 5 })).toEqual([middle.id, hard.id])
      expect(await ids({ bandMin: 3, bandMax: 3 })).toEqual([middle.id])
      expect(OpenGameQuery.safeParse({ ...box, bandMin: 6 }).success).toBe(false)
    } finally {
      await fresh.close()
    }
  })

  test('the map list: games in a box, filtered, soonest first; unplaced ones apart', async () => {
    const fresh = await createTestDb()
    try {
      const o = await seedUser(fresh, 'MapOrg')
      const mk = (h: number, over: Record<string, unknown> = {}) =>
        createGame(
          fresh.db,
          { userId: o },
          game({ startsAt: at(h).toISOString(), endsAt: at(h + 1).toISOString(), ...over }),
          T0,
        )
      const later = await mk(72)
      const sooner = await mk(30, { sport: 'pickleball' })
      await mk(40, { venueLocation: { lat: 21.03, lng: 105.85 } }) // Hanoi: outside the box
      await mk(50, { visibility: 'unlisted' })
      const nowhere = await mk(60, { venueLocation: null })
      const box = { minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }
      const list = (q: Record<string, unknown>) =>
        searchOpenGames(fresh.db, OpenGameQuery.parse(q), { now: T0 })

      const all = await list(box)
      expect(all.items.map((i) => i.game.id)).toEqual([sooner.id, later.id])
      expect(all.items[0]!.distanceM).not.toBeNull()
      expect(all.more).toBe(false)
      expect((await list({ ...box, sport: 'badminton' })).items.map((i) => i.game.id)).toEqual([
        later.id,
      ])
      const day = await list({ ...box, from: at(24).toISOString(), to: at(48).toISOString() })
      expect(day.items.map((i) => i.game.id)).toEqual([sooner.id])
      const page = await list({ ...box, limit: 1 })
      expect(page.items).toHaveLength(1)
      expect(page.more).toBe(true)

      const apart = await list({ placement: 'unplaced' })
      expect(apart.items.map((i) => i.game.id)).toEqual([nowhere.id])
      expect(apart.items[0]!.distanceM).toBeNull()
      await expect(list({})).rejects.toMatchObject({ problemCode: 'invalid_location' })
    } finally {
      await fresh.close()
    }
  })
})
