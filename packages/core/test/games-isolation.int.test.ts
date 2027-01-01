/**
 * Tenancy of games (ADR 0053). A game belongs to its organiser; its places to the players who
 * hold them. An outsider (A) never reads or changes an unlisted game or its places, through any
 * repository function or raw SQL as scm_app (RLS and the guard triggers); a player (P1) never
 * changes another player's (P2) place or the game itself. One case per exported repository
 * function (checked by the meta-test); the private game's rows are unchanged at the end.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { GamePinQuery, OpenGameQuery, OpenFeedQuery } from '@scm/contract'
import * as repos from '../src/games/repository'
import { withGameUser } from '../src/games/repository/tx'
import { createTestDb, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-06-01T01:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const here = { lat: 10.78, lng: 106.7 }
const notFound = { code: 'not_found' }

let O: string // organiser
let P1: string
let P2: string
let A: string // outsider
let clubA: string
let clubB: string
let adminB: string
const NOBODY = '0197f000-0000-7000-8000-000000000000'
let priv: { id: string; shareToken: string; p1: string; p2: string }
let pub: { id: string; p1: string }
let orgKey: string

const user = (userId: string) => ({ userId })

const game = (over: Record<string, unknown> = {}) => ({
  sport: 'badminton',
  format: 'open_session' as const,
  venueName: 'Hall 3',
  venueLocation: here,
  startsAt: at(48).toISOString(),
  endsAt: at(50).toISOString(),
  capacity: 4,
  pricePerPerson: 40_000,
  ...over,
})

async function snapshot() {
  const g = await t.raw.execute(sql`select * from games where id = ${priv.id}`)
  const p = await t.raw.execute(
    sql`select * from game_places where game_id = ${priv.id} order by id`,
  )
  const e = await t.raw.execute(
    sql`select count(*)::int as n from game_events where game_id = ${priv.id}`,
  )
  const a = await t.raw.execute(sql`select * from organiser_payment_accounts where user_id = ${O}`)
  return JSON.stringify([g.rows, p.rows, e.rows, a.rows])
}
let before = ''

beforeAll(async () => {
  t = await createTestDb()
  O = await seedUser(t, 'Organiser')
  P1 = await seedUser(t, 'PlayerOne')
  P2 = await seedUser(t, 'PlayerTwo')
  A = await seedUser(t, 'Outsider')
  adminB = await seedUser(t, 'AdminB')
  clubA = await seedClub(t, 'A FC', A)
  clubB = await seedClub(t, 'B FC', adminB)
  await repos.setOrganiserPaymentAccount(t.db, user(O), {
    bankBin: '970436',
    accountNumber: '0011223344',
    accountName: 'ORGANISER',
  })
  orgKey = (await repos.issueOrganiserSepayKey(t.db, user(O))).apiKey
  const g = await repos.createGame(t.db, user(O), game({ visibility: 'unlisted' }), T0)
  const v1 = await repos.joinGame(t.db, user(P1), g.id, { shareToken: g.shareToken }, T0)
  const v2 = await repos.joinGame(t.db, user(P2), g.id, { shareToken: g.shareToken }, T0)
  priv = { id: g.id, shareToken: g.shareToken!, p1: v1.myPlace!.id, p2: v2.myPlace!.id }
  const gp = await repos.createGame(t.db, user(O), game(), T0)
  const vp = await repos.joinGame(t.db, user(P1), gp.id, {}, T0)
  pub = { id: gp.id, p1: vp.myPlace!.id }
  // B's club game, unlisted.
  await repos.createGame(
    t.db,
    { clubId: clubB, userId: adminB, role: 'admin' },
    game({ clubId: clubB, visibility: 'unlisted', pricePerPerson: 0 }),
    T0,
  )
  before = await snapshot()
}, 120_000)

afterAll(async () => {
  await t?.close()
})

const cases: Record<string, () => Promise<void>> = {
  async acceptGamePlace() {
    await expect(repos.acceptGamePlace(t.db, user(A), priv.id, priv.p1, T0)).rejects.toMatchObject(
      notFound,
    )
    await expect(repos.acceptGamePlace(t.db, user(P1), priv.id, priv.p2, T0)).rejects.toMatchObject(
      {
        problemCode: 'not_organiser',
      },
    )
  },
  async cancelGame() {
    await expect(repos.cancelGame(t.db, user(A), priv.id, {}, T0)).rejects.toMatchObject(notFound)
    await expect(repos.cancelGame(t.db, user(P1), priv.id, {}, T0)).rejects.toMatchObject({
      problemCode: 'not_organiser',
    })
  },
  async confirmGamePlace() {
    await expect(repos.confirmGamePlace(t.db, user(A), priv.id, T0)).rejects.toMatchObject(notFound)
  },
  async createGame() {
    // Another club's id without its context, or with a forged context, is refused.
    await expect(
      repos.createGame(t.db, user(A), game({ clubId: clubB, pricePerPerson: 0 }), T0),
    ).rejects.toMatchObject(notFound)
    await expect(
      repos.createGame(
        t.db,
        { clubId: clubA, userId: A, role: 'admin' },
        game({ clubId: clubB, pricePerPerson: 0 }),
        T0,
      ),
    ).rejects.toMatchObject(notFound)
  },
  async getGame() {
    await expect(repos.getGame(t.db, user(A), priv.id)).rejects.toMatchObject(notFound)
    await expect(
      repos.getGame(t.db, user(A), priv.id, { shareToken: 'x'.repeat(22) }),
    ).rejects.toMatchObject(notFound)
    // The link shows the game, not who plays in it.
    const v = await repos.getGame(t.db, user(A), priv.id, { shareToken: priv.shareToken })
    expect(v).toMatchObject({
      viewerRole: 'visitor',
      myPlace: null,
      places: [],
      events: [],
      shareToken: null,
    })
    // A player sees the line-up but not the organiser's log or other players' payments.
    const p = await repos.getGame(t.db, user(P1), priv.id)
    expect(p.places.map((x) => x.id)).toEqual([priv.p2])
    expect(p.places[0]!.paid).toBeNull()
    expect(p.events).toEqual([])
  },
  async joinGame() {
    await expect(repos.joinGame(t.db, user(A), priv.id, {}, T0)).rejects.toMatchObject(notFound)
  },
  async leaveGame() {
    await expect(repos.leaveGame(t.db, user(A), priv.id, T0)).rejects.toMatchObject(notFound)
    await expect(repos.leaveGame(t.db, user(A), pub.id, T0)).rejects.toMatchObject({
      problemCode: 'not_in_game',
    })
  },
  async listClubGames() {
    const a = await repos.listClubGames(
      t.db,
      { clubId: clubA, userId: A, role: 'admin' },
      { now: T0 },
    )
    expect(a.items).toEqual([])
    const b = await repos.listClubGames(
      t.db,
      { clubId: clubB, userId: adminB, role: 'admin' },
      { now: T0 },
    )
    expect(b.items).toHaveLength(1)
  },
  async listMyGames() {
    expect((await repos.listMyGames(t.db, user(A), { now: T0 })).items).toEqual([])
    const p1 = await repos.listMyGames(t.db, user(P1), { now: T0 })
    expect(p1.items.map((i) => i.game.id).sort()).toEqual([priv.id, pub.id].sort())
    expect(p1.items.every((i) => i.role === 'player' && i.pendingRequests === 0)).toBe(true)
  },
  async lockGameLineup() {
    await expect(repos.lockGameLineup(t.db, user(A), priv.id, T0)).rejects.toMatchObject(notFound)
    await expect(repos.lockGameLineup(t.db, user(P1), priv.id, T0)).rejects.toMatchObject({
      problemCode: 'not_organiser',
    })
  },
  async markGameNoShow() {
    await expect(
      repos.markGameNoShow(t.db, user(A), priv.id, priv.p1, at(49)),
    ).rejects.toMatchObject(notFound)
    await expect(
      repos.markGameNoShow(t.db, user(P1), priv.id, priv.p2, at(49)),
    ).rejects.toMatchObject({
      problemCode: 'not_organiser',
    })
  },
  async removeGamePlace() {
    await expect(repos.removeGamePlace(t.db, user(A), priv.id, priv.p1, T0)).rejects.toMatchObject(
      notFound,
    )
    await expect(repos.removeGamePlace(t.db, user(P1), priv.id, priv.p2, T0)).rejects.toMatchObject(
      {
        problemCode: 'not_organiser',
      },
    )
    // The organiser of another game cannot reach this game's place through their own game.
    await expect(repos.removeGamePlace(t.db, user(O), pub.id, priv.p1, T0)).rejects.toMatchObject(
      notFound,
    )
  },
  async setGamePlacePaid() {
    await expect(
      repos.setGamePlacePaid(t.db, user(A), priv.id, priv.p1, true, T0),
    ).rejects.toMatchObject(notFound)
    await expect(
      repos.setGamePlacePaid(t.db, user(P1), priv.id, priv.p1, true, T0),
    ).rejects.toMatchObject({
      problemCode: 'not_organiser',
    })
  },
  async unlockGameLineup() {
    await expect(repos.unlockGameLineup(t.db, user(A), priv.id, T0)).rejects.toMatchObject(notFound)
  },
  async updateGame() {
    await expect(repos.updateGame(t.db, user(A), priv.id, { note: 'x' }, T0)).rejects.toMatchObject(
      notFound,
    )
    await expect(
      repos.updateGame(t.db, user(P1), priv.id, { note: 'x' }, T0),
    ).rejects.toMatchObject({
      problemCode: 'not_organiser',
    })
  },
  async getOrganiserPaymentAccount() {
    await expect(repos.getOrganiserPaymentAccount(t.db, user(A))).rejects.toMatchObject(notFound)
  },
  async setOrganiserPaymentAccount() {
    const a = await repos.setOrganiserPaymentAccount(t.db, user(A), {
      bankBin: '970436',
      accountNumber: '9999999999',
      accountName: 'OUTSIDER',
    })
    expect(a.sepayConnected).toBe(false)
  },
  async issueOrganiserSepayKey() {
    const fresh = await seedUser(t, 'NoAccountYet')
    await expect(repos.issueOrganiserSepayKey(t.db, user(fresh))).rejects.toMatchObject({
      problemCode: 'payment_account_required',
    })
  },
  async receiveOrganiserPaymentWebhook() {
    const aKey = (await repos.issueOrganiserSepayKey(t.db, user(A))).apiKey
    // A's own key does not open O's webhook.
    await expect(
      repos.receiveOrganiserPaymentWebhook(t.db, O, `Apikey ${aKey}`, '{}'),
    ).rejects.toMatchObject({ problemCode: 'webhook_unauthorized' })
    await expect(
      repos.receiveOrganiserPaymentWebhook(t.db, 'not-a-uuid', `Apikey ${orgKey}`, '{}'),
    ).rejects.toMatchObject({ problemCode: 'webhook_unauthorized' })
  },
  async runGameSweep() {
    // Nothing due yet: the sweep leaves every game as it was (checked by the snapshot).
    expect(await repos.runGameSweep(t.db, { now: T0 })).toEqual({
      lapsed: 0,
      movedUp: 0,
      reminded: 0,
      startingSoon: 0,
      played: 0,
    })
  },
  async getPublicGame() {
    // Nobody is acting: the unlisted game is as unknown as one that never was.
    expect((await repos.getPublicGame(t.db, pub.id)).id).toBe(pub.id)
    for (const id of [priv.id, NOBODY, 'not-a-uuid'])
      await expect(repos.getPublicGame(t.db, id)).rejects.toMatchObject({
        code: 'not_found',
        message: 'Game not found',
      })
  },
  async searchOpenFeed() {
    const f = await repos.searchOpenFeed(t.db, null, OpenFeedQuery.parse({ ...here }), { now: T0 })
    const ids = f.items.map((i) => (i.kind === 'game' ? i.game.game.id : i.match.post.id))
    expect(ids).toEqual([pub.id])
  },
  async searchOpenGamePins() {
    const p = await repos.searchOpenGamePins(
      t.db,
      GamePinQuery.parse({ minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }),
      { now: T0 },
    )
    expect(p.pins.map((x) => x.next.gameId)).toEqual([pub.id])
  },
  async searchOpenGames() {
    // Anonymous, like the pins: only the public game, never the unlisted one.
    const l = await repos.searchOpenGames(
      t.db,
      OpenGameQuery.parse({ minLat: 10.7, minLng: 106.6, maxLat: 10.9, maxLng: 106.8 }),
      { now: T0 },
    )
    expect(l.items.map((x) => x.game.id)).toEqual([pub.id])
  },
}

describe('games isolation: one case per repository function', () => {
  for (const [name, run] of Object.entries(cases)) test(name, run)

  test('every exported repository function has an isolation case', () => {
    const exported = Object.entries(repos)
      .filter(([, v]) => typeof v === 'function')
      .map(([k]) => k)
      .sort()
    expect(Object.keys(cases).sort()).toEqual(exported)
  })
})

describe('games isolation: raw SQL as scm_app (RLS and guard triggers)', () => {
  const as = <T>(userId: string, fn: Parameters<typeof withGameUser<T>>[2]) =>
    withGameUser(t.db, { userId }, fn)
  const count = (r: unknown) => (r as { rows: unknown[] }).rows.length

  test('an outsider sees neither the unlisted game nor its places, and changes nothing', async () => {
    await as(A, async (tx) => {
      expect(count(await tx.execute(sql`select id from games where id = ${priv.id}`))).toBe(0)
      expect(
        count(await tx.execute(sql`select id from game_places where game_id = ${priv.id}`)),
      ).toBe(0)
      expect(
        count(await tx.execute(sql`select id from game_events where game_id = ${priv.id}`)),
      ).toBe(0)
      expect(
        count(
          await tx.execute(
            sql`select user_id from organiser_payment_accounts where user_id = ${O}`,
          ),
        ),
      ).toBe(0)
      expect(
        count(
          await tx.execute(
            sql`update game_places set state = 'left' where game_id = ${priv.id} returning id`,
          ),
        ),
      ).toBe(0)
      expect(
        count(
          await tx.execute(sql`update games set capacity = 40 where id = ${priv.id} returning id`),
        ),
      ).toBe(0)
    })
    // A public game's places stay private to the people in it.
    await as(A, async (tx) => {
      expect(
        count(await tx.execute(sql`select id from game_places where game_id = ${pub.id}`)),
      ).toBe(0)
    })
  })

  test("a player cannot take, free or mark another player's place", async () => {
    await expect(
      as(P1, (tx) => tx.execute(sql`update game_places set state = 'left' where id = ${priv.p2}`)),
    ).rejects.toThrow()
    await expect(
      as(P1, (tx) =>
        tx.execute(
          sql`update game_places set paid_at = now(), paid_by = 'organiser' where id = ${priv.p1}`,
        ),
      ),
    ).rejects.toThrow()
    await expect(
      as(P1, (tx) =>
        tx.execute(sql`insert into game_places (game_id, organiser_id, user_id, display_name, state)
          values (${priv.id}, ${O}, ${P2}, 'Fake', 'confirmed')`),
      ),
    ).rejects.toThrow()
  })

  test('a player cannot change the game beyond the counters', async () => {
    await expect(
      as(P1, (tx) => tx.execute(sql`update games set capacity = 40 where id = ${priv.id}`)),
    ).rejects.toThrow()
    await expect(
      as(P1, (tx) => tx.execute(sql`update games set organiser_id = ${P1} where id = ${priv.id}`)),
    ).rejects.toThrow()
  })

  test('nobody opens a game in another person name', async () => {
    await expect(
      as(A, (tx) =>
        tx.execute(sql`insert into games (organiser_id, organiser_name, share_token, venue_name, starts_at,
          ends_at, sport, format, capacity, slots)
          values (${O}, 'Fake', 'tok_tok_tok_tok_tok_', 'X', now() + interval '1 day',
          now() + interval '25 hours', 'badminton', 'open_session', 4, '[{"key":"*","capacity":4}]')`),
      ),
    ).rejects.toThrow()
  })

  test("the unlisted game's rows are unchanged after all of the above", async () => {
    expect(await snapshot()).toBe(before)
  })
})
