/**
 * Sports and formats on match posts (ADR 0052): the sports table, the rules that depend on it,
 * the host-declared team fields, the derived post state and the feed filters. A post stays
 * club against club; individual players join games instead (ADR 0053).
 */
import { MatchPostInput, OpenMatchQuery } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { searchOpenMatches } from '../src/discovery/repository'
import { postState } from '../src/matches/domain'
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

/** A volleyball team match: no pitch size, the teams and the game declared by the host. */
const volleyball = (over: Partial<MatchPostInput> = {}): MatchPostInput =>
  base({
    sport: 'volleyball',
    pitchType: null,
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
  test('lists the active sports in order, each with its formats and pitch sizes', async () => {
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
      formats: ['team_match', 'open_session', 'fill_in'],
      pitchTypes: ['five_a_side', 'seven_a_side', 'eleven_a_side'],
    })
    // Every sport takes team matches, open sessions and fill-ins (ADR 0053 step 1).
    expect(list.every((s) => s.formats.join() === 'team_match,open_session,fill_in')).toBe(true)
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

describe('posting', () => {
  test('a post without sport or format is a football team match, as before', async () => {
    const view = await m.createMatchPost(t.db, admin(host), base(), at(0))
    expect(view).toMatchObject({
      sport: 'football',
      format: 'team_match',
      pitchType: 'seven_a_side',
      postState: 'open',
      genderMix: null,
      amenities: [],
    })
    expect(view.postedAt).toBeInstanceOf(Date)
  })

  test('a sport without pitch sizes posts without one; team fields are kept', async () => {
    const view = await m.createMatchPost(t.db, admin(host), volleyball(), at(0))
    expect(view).toMatchObject({
      sport: 'volleyball',
      pitchType: null,
      genderMix: 'mixed',
      amenities: ['roof', 'water'],
    })
  })

  test('rules that depend on the sport row are refused with their own codes', async () => {
    const refuse = (input: MatchPostInput) => m.createMatchPost(t.db, admin(host), input, at(0))
    await expect(refuse(volleyball({ sport: 'curling' }))).rejects.toMatchObject({
      problemCode: 'sport_not_supported',
    })
    await expect(refuse(volleyball({ pitchType: 'five_a_side' }))).rejects.toMatchObject({
      problemCode: 'pitch_type_mismatch',
    })
    await expect(refuse(base({ pitchType: null }))).rejects.toMatchObject({
      problemCode: 'pitch_type_mismatch',
    })
    await expect(refuse(base({ pitchType: 'futsal' }))).rejects.toMatchObject({
      problemCode: 'pitch_type_mismatch',
    })
    await t.db.execute(sql`update sports set active = false where id = 'table_tennis'`)
    await expect(refuse(volleyball({ sport: 'table_tennis' }))).rejects.toMatchObject({
      problemCode: 'sport_not_supported',
    })
    await t.db.execute(sql`update sports set active = true where id = 'table_tennis'`)
  })

  test('a post is a team match: the contract and the database refuse other formats', async () => {
    expect(MatchPostInput.safeParse({ ...base(), format: 'open_session' }).success).toBe(false)
    expect(MatchPostInput.safeParse({ ...base(), amenities: ['roof', 'roof'] }).success).toBe(false)
    const row = await m.createMatchPost(t.db, admin(host), volleyball(), at(0))
    await expect(
      t.db.execute(sql`update match_posts set format = 'open_session' where id = ${row.id}::uuid`),
    ).rejects.toThrow()
    await expect(
      t.db.execute(sql`update match_posts set amenities = '{sauna}' where id = ${row.id}::uuid`),
    ).rejects.toThrow()
    await expect(
      t.db.execute(sql`update match_posts set gender_mix = 'kids' where id = ${row.id}::uuid`),
    ).rejects.toThrow()
  })

  test('post state follows the status', () => {
    expect(postState('draft')).toBe('open')
    expect(postState('open')).toBe('open')
    expect(postState('pending_deposit')).toBe('locked')
    expect(postState('confirmed')).toBe('locked')
    expect(postState('played')).toBe('locked')
    expect(postState('cancelled_by_host')).toBe('cancelled')
    expect(postState('expired')).toBe('cancelled')
    expect(postState('voided')).toBe('cancelled')
  })
})

describe('feed and accepting', () => {
  test('the feed filters by sport and format and carries the new fields', async () => {
    const foot = await published(
      base({ startsAt: at(30).toISOString(), endsAt: at(31).toISOString() }),
    )
    const vb = await published(
      volleyball({ startsAt: at(31).toISOString(), endsAt: at(33).toISOString() }),
    )
    const find = (q: Record<string, string>) =>
      searchOpenMatches(t.db, member(other), OpenMatchQuery.parse({ level: 'any', ...q }), {
        now: at(1),
      })
    expect((await find({})).items.map((i) => i.post.id)).toEqual(
      expect.arrayContaining([foot.id, vb.id]),
    )
    const items = (await find({ sport: 'volleyball' })).items
    expect(items.map((i) => i.post.id)).toEqual([vb.id])
    expect(items[0]!.post).toMatchObject({
      sport: 'volleyball',
      format: 'team_match',
      pitchType: null,
      postState: 'open',
      genderMix: 'mixed',
      amenities: ['roof', 'water'],
    })
    expect(Date.parse(items[0]!.post.postedAt)).not.toBeNaN()
    expect((await find({ format: 'team_match' })).items.length).toBeGreaterThanOrEqual(2)
    const anon = await searchOpenMatches(
      t.db,
      null,
      OpenMatchQuery.parse({ sport: 'volleyball' }),
      {
        now: at(1),
      },
    )
    expect(anon.items.map((i) => i.post.id)).toEqual([vb.id])
  })

  test('a team match of any sport is accepted as before; it is then locked', async () => {
    const vb = await published(
      volleyball({ startsAt: at(44).toISOString(), endsAt: at(45).toISOString() }),
    )
    const accepted = await m.acceptMatchPost(t.db, admin(other), vb.shareToken, at(1))
    expect(accepted).toMatchObject({ sport: 'volleyball', postState: 'locked' })
  })
})
