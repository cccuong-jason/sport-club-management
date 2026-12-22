/**
 * The viewer's schedule (ADR 0057): matches of their clubs and their games in one list, and
 * nothing of clubs or games they are not part of.
 */
import type { MatchPostInput } from '@scm/contract'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as g from '../src/games'
import * as m from '../src/matches/repository'
import { getMySchedule } from '../src/schedule'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-06-01T03:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)

let me: string
let stranger: string
let pending: string
let organiser: string
let mine: { id: string; admin: string }
let rival: { id: string; admin: string }
const ids: Record<string, string> = {}

const admin = (c: { id: string; admin: string }) => ctxOf(c.id, c.admin, 'admin')

const post = (h: number, over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueName: 'Hoa Lu Pitch',
  venueAddress: '2 Dinh Tien Hoang, Quan Phu Nhuan, TP.HCM',
  venueLocation: { lat: 10.79, lng: 106.7 },
  startsAt: at(h).toISOString(),
  endsAt: at(h + 2).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 0,
  ...over,
})

async function match(host: typeof mine, guest: typeof mine | null, h: number) {
  const p = await m.createMatchPost(t.db, admin(host), post(h), T0)
  await m.openMatchPost(t.db, admin(host), p.id, T0)
  if (guest) await m.acceptMatchPost(t.db, admin(guest), p.shareToken, T0)
  return p.id
}

const session = (h: number, over: Record<string, unknown> = {}) => ({
  sport: 'badminton',
  format: 'open_session' as const,
  venueName: 'Hall 3',
  startsAt: at(h).toISOString(),
  endsAt: at(h + 2).toISOString(),
  capacity: 2,
  visibility: 'unlisted' as const,
  ...over,
})

async function game(h: number, over: Record<string, unknown> = {}) {
  const x = await g.createGame(t.db, { userId: organiser }, session(h, over), T0)
  return { id: x.id, shareToken: x.shareToken! }
}
const join = (x: { id: string; shareToken: string }, userId: string) =>
  g.joinGame(t.db, { userId }, x.id, { shareToken: x.shareToken }, T0)

const list = async (userId: string, q = {}) =>
  (await getMySchedule(t.db, { userId }, q, T0)).items.map((i) => [i.id, i.status])

beforeAll(async () => {
  t = await createTestDb()
  me = await seedUser(t, 'Me')
  stranger = await seedUser(t, 'Stranger')
  pending = await seedUser(t, 'Pending')
  organiser = await seedUser(t, 'Organiser')
  const a = await seedUser(t, 'MineAdmin')
  const b = await seedUser(t, 'RivalAdmin')
  mine = { id: await seedClub(t, 'Mine FC', a), admin: a }
  rival = { id: await seedClub(t, 'Rival FC', b), admin: b }
  await seedMember(t, mine.id, me)
  await seedMember(t, mine.id, pending, 'pending_approval')

  ids.home = await match(mine, rival, 30)
  ids.away = await match(rival, mine, 60)
  await m.cancelMatch(t.db, admin(rival), ids.away, at(1))
  await match(mine, null, 40) // still a post
  ids.far = await match(mine, rival, 24 * 9)

  const joined = await game(24)
  await join(joined, me)
  ids.joined = joined.id
  const full = await game(26)
  await join(full, stranger)
  await join(full, organiser)
  await join(full, me)
  ids.waiting = full.id
  const off = await game(50)
  await join(off, me)
  await g.cancelGame(t.db, { userId: organiser }, off.id, {}, at(1))
  ids.off = off.id
  const left = await game(52)
  await join(left, me)
  await g.leaveGame(t.db, { userId: me }, left.id, at(1))
  ids.left = left.id
}, 120_000)

afterAll(async () => {
  await t?.close()
})

describe('getMySchedule', () => {
  test('seven days of club matches and games, soonest first, cancelled ones included', async () => {
    expect(await list(me)).toEqual([
      [ids.joined, 'joined'],
      [ids.waiting, 'pending'],
      [ids.home, 'confirmed'],
      [ids.off, 'cancelled'],
      [ids.away, 'cancelled'],
    ])
  })

  test('an item carries what the card shows', async () => {
    const { items, from, to } = await getMySchedule(t.db, { userId: me }, {}, T0)
    expect([from, to]).toEqual(['2027-05-31T17:00:00.000Z', '2027-06-07T17:00:00.000Z'])
    expect(items.find((i) => i.id === ids.home)).toMatchObject({
      kind: 'match',
      sport: 'football',
      format: 'team_match',
      pitchType: 'seven_a_side',
      clubId: mine.id,
      clubName: 'Mine FC',
      side: 'host',
      opponentName: 'Rival FC',
      venue: {
        name: 'Hoa Lu Pitch',
        district: 'Phu Nhuan',
        location: { lat: 10.79, lng: 106.7 },
      },
    })
    expect(items.find((i) => i.id === ids.away)).toMatchObject({
      side: 'guest',
      clubName: 'Mine FC',
      opponentName: 'Rival FC',
    })
    expect(items.find((i) => i.id === ids.joined)).toMatchObject({
      kind: 'game',
      sport: 'badminton',
      format: 'open_session',
      role: 'player',
      organiserName: 'Organiser',
      venue: { name: 'Hall 3', district: null, location: null },
    })
  })

  test('the next page starts where the last one ended', async () => {
    const first = await getMySchedule(t.db, { userId: me }, {}, T0)
    expect(await list(me, { from: first.to })).toEqual([[ids.far, 'confirmed']])
  })

  test('a viewer in both clubs sees a match once', async () => {
    const both = await seedUser(t, 'Both')
    await seedMember(t, mine.id, both)
    await seedMember(t, rival.id, both)
    expect((await list(both)).map(([id]) => id)).toEqual([ids.home, ids.away])
  })

  test('the organiser sees the games they run', async () => {
    expect((await list(organiser)).map(([, s]) => s)).toEqual([
      'joined',
      'joined',
      'cancelled',
      'joined',
    ])
  })

  test('others see nothing of it: a stranger, and a member not yet approved', async () => {
    expect(await list(pending)).toEqual([])
    // The stranger holds a place in one of the games, and only sees that one.
    expect(await list(stranger)).toEqual([[ids.waiting, 'joined']])
  })
})
