/**
 * Sports and game formats on match posts (ADR 0052): the sports table, the rules that
 * depend on it, the derived slot state, the feed filters and the formats a club cannot
 * accept.
 */
import { OpenMatchQuery, type MatchPostInput } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { searchOpenMatches } from '../src/discovery/repository'
import * as m from '../src/matches/repository'
import { listSports } from '../src/matches/repository/sports'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-03-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)

type Club = { id: string; admin: string; member: string }
let host: Club
let other: Club

async function club(name: string): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  const member = await seedUser(t, `${name}Player`)
  const id = await seedClub(t, `${name} FC`, admin)
  await seedMember(t, id, member)
  return { id, admin, member }
}
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const member = (c: Club) => ctxOf(c.id, c.member, 'member')

const base = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueName: 'Court 3, Thu Duc',
  startsAt: at(48).toISOString(),
  endsAt: at(50).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 1,
  levelMax: 3,
  feeSplit: 'split_even',
  pitchFee: 600_000,
  depositAmount: 0,
  visibility: 'public',
  ...over,
})

/** A per-person game: no pitch size, the host collects from each player. */
const session = (over: Partial<MatchPostInput> = {}): MatchPostInput =>
  base({
    sport: 'badminton',
    format: 'open_session',
    pitchType: null,
    capacity: 10,
    slotsFilled: 7,
    feeSplit: 'host_pays',
    pitchFee: null,
    pricePerPerson: 80_000,
    genderMix: 'mixed',
    amenities: ['roof', 'water'],
    ...over,
  })

async function published(input: MatchPostInput) {
  const draft = await m.createMatchPost(t.db, admin(host), input, at(0))
  await m.openMatchPost(t.db, admin(host), draft.id, at(0))
  return draft
}

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host')
  other = await club('Other')
})

afterAll(async () => {
  await t?.close()
})

describe('sports table', () => {
  test('lists the active sports in order, with their formats and pitch sizes', async () => {
    const list = await listSports(t.db)
    expect(list.map((s) => s.id)).toEqual([
      'football',
      'futsal',
      'volleyball',
      'basketball',
      'badminton',
      'pickleball',
      'tennis',
      'table_tennis',
    ])
    expect(list[0]).toEqual({
      id: 'football',
      formats: ['team_match', 'fill_in'],
      pitchTypes: ['five_a_side', 'seven_a_side', 'eleven_a_side'],
      positions: true,
    })
    expect(list.find((s) => s.id === 'badminton')?.formats).toContain('doubles')
  })

  test('the app role reads the list but cannot change it', async () => {
    await expect(
      t.db.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_app`)
        await tx.execute(sql`update sports set active = false where id = 'football'`)
      }),
    ).rejects.toThrow()
  })
})

describe('posting by format', () => {
  test('a post without sport or format is a football team match, as before', async () => {
    const view = await m.createMatchPost(t.db, admin(host), base(), at(0))
    expect(view).toMatchObject({
      sport: 'football',
      format: 'team_match',
      pitchType: 'seven_a_side',
      capacity: null,
      slotsFilled: 0,
      slotState: 'open',
      neededPositions: [],
      genderMix: null,
      pricePerPerson: null,
      amenities: [],
    })
    expect(view.postedAt).toBeInstanceOf(Date)
  })

  test('sessions, fixed sides and fill-ins keep their places and price per person', async () => {
    const s = await m.createMatchPost(t.db, admin(host), session(), at(0))
    expect(s).toMatchObject({
      sport: 'badminton',
      format: 'open_session',
      pitchType: null,
      capacity: 10,
      slotsFilled: 7,
      slotState: 'open',
      pricePerPerson: 80_000,
      genderMix: 'mixed',
      amenities: ['roof', 'water'],
    })
    const d = await m.createMatchPost(
      t.db,
      admin(host),
      session({ sport: 'pickleball', format: 'doubles', capacity: 4, slotsFilled: 3 }),
      at(0),
    )
    expect(d.slotState).toBe('open')
    const f = await m.createMatchPost(
      t.db,
      admin(host),
      base({
        format: 'fill_in',
        capacity: 2,
        slotsFilled: 0,
        neededPositions: ['mf', 'fw'],
        feeSplit: 'host_pays',
        pitchFee: null,
        pricePerPerson: 60_000,
      }),
      at(0),
    )
    expect(f).toMatchObject({ format: 'fill_in', neededPositions: ['mf', 'fw'], capacity: 2 })
  })

  test('slot states follow the counts', async () => {
    const full = await m.createMatchPost(t.db, admin(host), session({ slotsFilled: 10 }), at(0))
    expect(full.slotState).toBe('full')
    const wait = await m.createMatchPost(
      t.db,
      admin(host),
      session({ slotsFilled: 10, waitlist: true }),
      at(0),
    )
    expect(wait.slotState).toBe('waitlist')
    const almost = await m.createMatchPost(t.db, admin(host), session({ slotsFilled: 9 }), at(0))
    expect(almost.slotState).toBe('almost_full')
  })

  test('rules that depend on the sport row are refused with their own codes', async () => {
    const refuse = (input: MatchPostInput) => m.createMatchPost(t.db, admin(host), input, at(0))
    await expect(refuse(session({ sport: 'curling' }))).rejects.toMatchObject({
      problemCode: 'sport_not_supported',
    })
    await expect(
      refuse(base({ sport: 'badminton', pitchType: null, format: 'team_match' })),
    ).rejects.toMatchObject({ problemCode: 'format_not_supported' })
    await expect(refuse(session({ pitchType: 'five_a_side' }))).rejects.toMatchObject({
      problemCode: 'pitch_type_mismatch',
    })
    await expect(refuse(base({ pitchType: null }))).rejects.toMatchObject({
      problemCode: 'pitch_type_mismatch',
    })
    await expect(refuse(base({ pitchType: 'futsal' }))).rejects.toMatchObject({
      problemCode: 'pitch_type_mismatch',
    })
    await expect(
      refuse(session({ format: 'fill_in', capacity: 2, slotsFilled: 0, neededPositions: ['gk'] })),
    ).rejects.toMatchObject({ problemCode: 'positions_not_supported' })
  })

  test('format rules that hold for every sport are input validation', async () => {
    const refuse = (input: MatchPostInput) => m.createMatchPost(t.db, admin(host), input, at(0))
    await expect(refuse(base({ capacity: 10 }))).rejects.toThrow(/team match has no capacity/)
    await expect(refuse(base({ pricePerPerson: 50_000 }))).rejects.toThrow(/per-person price/)
    await expect(refuse(session({ capacity: null }))).rejects.toThrow(/capacity is required/)
    await expect(refuse(session({ format: 'singles', capacity: 4 }))).rejects.toThrow(
      /capacity must be 2/,
    )
    await expect(refuse(session({ slotsFilled: 11 }))).rejects.toThrow(/exceeds capacity/)
    await expect(refuse(session({ depositAmount: 100_000 }))).rejects.toThrow(/deposit/)
    await expect(refuse(session({ feeSplit: 'split_even' }))).rejects.toThrow(/host_pays/)
    await expect(refuse(session({ neededPositions: ['gk'] }))).rejects.toThrow(/fill-in/)
    await expect(
      refuse(
        base({
          format: 'fill_in',
          capacity: 1,
          neededPositions: ['gk', 'fw'],
          feeSplit: 'host_pays',
          pitchFee: null,
        }),
      ),
    ).rejects.toThrow(/More positions/)
  })

  test('the database refuses a row that breaks a format rule, whatever the caller', async () => {
    const row = await m.createMatchPost(t.db, admin(host), session(), at(0))
    await expect(
      t.db.execute(sql`update match_posts set slots_filled = 11 where id = ${row.id}::uuid`),
    ).rejects.toThrow()
    await expect(
      t.db.execute(sql`update match_posts set format = 'team_match' where id = ${row.id}::uuid`),
    ).rejects.toThrow()
    await expect(
      t.db.execute(sql`update match_posts set amenities = '{sauna}' where id = ${row.id}::uuid`),
    ).rejects.toThrow()
  })
})

describe('feed and accepting', () => {
  test('the feed filters by sport and format and carries the slot fields', async () => {
    const team = await published(
      base({ startsAt: at(30).toISOString(), endsAt: at(31).toISOString() }),
    )
    const s = await published(
      session({ startsAt: at(31).toISOString(), endsAt: at(33).toISOString() }),
    )
    const find = (q: Record<string, string>) =>
      searchOpenMatches(t.db, member(other), OpenMatchQuery.parse({ level: 'any', ...q }), {
        now: at(1),
      })
    const all = (await find({})).items.map((i) => i.post.id)
    expect(all).toEqual(expect.arrayContaining([team.id, s.id]))
    const badminton = (await find({ sport: 'badminton' })).items
    expect(badminton.map((i) => i.post.id)).toEqual([s.id])
    expect(badminton[0]!.post).toMatchObject({
      sport: 'badminton',
      format: 'open_session',
      pitchType: null,
      capacity: 10,
      slotsFilled: 7,
      slotState: 'open',
      pricePerPerson: 80_000,
      amenities: ['roof', 'water'],
      genderMix: 'mixed',
      neededPositions: [],
    })
    expect(Date.parse(badminton[0]!.post.postedAt)).not.toBeNaN()
    expect((await find({ format: 'team_match' })).items.map((i) => i.post.id)).toEqual([team.id])
    const anon = await searchOpenMatches(t.db, null, OpenMatchQuery.parse({ sport: 'badminton' }), {
      now: at(1),
    })
    expect(anon.items.map((i) => i.post.id)).toEqual([s.id])
  })

  test('a club can accept a team match only', async () => {
    const s = await published(
      session({ startsAt: at(40).toISOString(), endsAt: at(42).toISOString() }),
    )
    await expect(m.acceptMatchPost(t.db, admin(other), s.shareToken, at(1))).rejects.toMatchObject({
      problemCode: 'format_not_acceptable',
    })
    const team = await published(
      base({ startsAt: at(44).toISOString(), endsAt: at(45).toISOString() }),
    )
    const accepted = await m.acceptMatchPost(t.db, admin(other), team.shareToken, at(1))
    expect(accepted.slotState).toBe('locked')
  })
})
