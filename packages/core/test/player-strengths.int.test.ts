/**
 * Strengths, designs and the look of a card on a real Postgres with RLS (ADR 0076): who may choose
 * for whom and when, that nobody can read who chose what, the daily batch, what deleting a card
 * leaves, designs earned from real play, and pictures (written anew, replaced, reported, deleted).
 */
import { PLAYER_CARD_TERMS_VERSION, type CardPhotoInput } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { replaceMapAreas } from '../src/areas'
import { withUser } from '../src/db/client'
import {
  playerCardLooks,
  playerDesignProgress,
  playerPhotoDeletions,
  playerPhotoReports,
  playerStrengthPicks,
  playerStrengthResiduals,
  playerStrengths,
} from '../src/db/player-strengths-schema'
import { createGame, joinGame, markGameNoShow, runGameSweep } from '../src/games/repository'
import * as m from '../src/matches/repository'
import * as card from '../src/player-card/repository'
import type { Storage } from '../src/storage'
import { squareArea } from './helpers/areas'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-04-01T00:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const u = (userId: string) => ({ userId })

let organiser: string
let P: string[] = []
let noCard: string
let outsider: string

async function withCard(name: string) {
  const id = await seedUser(t, name)
  await card.upsertPlayerProfile(
    t.db,
    u(id),
    { displayName: name, homeProvince: null, acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION },
    T0,
  )
  return id
}

/** A game these people played, `kickoff` hours after T0; swept, so it counts as played. */
async function playedGame(
  kickoff: number,
  who: string[],
  sport = 'badminton',
  venueLocation = { lat: 10.78, lng: 106.7 },
) {
  const g = await createGame(
    t.db,
    u(organiser),
    {
      sport,
      format: 'open_session',
      venueName: 'Hall 3',
      venueLocation,
      startsAt: at(kickoff).toISOString(),
      endsAt: at(kickoff + 2).toISOString(),
      capacity: 12,
      pricePerPerson: 0,
    },
    at(kickoff - 40),
  )
  for (const id of who) await joinGame(t.db, u(id), g.id, {}, at(kickoff - 39))
  return g.id
}
const sweep = (h: number) => runGameSweep(t.db, { now: at(h) })

const see = (who: string, game: string, h: number) =>
  card.getGameStrengths(t.db, u(who), game, at(h))
async function pick(who: string, game: string, name: string, skills: string[], h: number) {
  const view = await see(who, game, h)
  const person = view.people.find((p) => p.displayName === name)
  return card.pickGameStrengths(t.db, u(who), game, person!.id, { skills }, at(h))
}
const refresh = (h: number) => card.runPlayerStatsRefresh(t.db, at(h))
const numbers = async (userId: string) => (await card.getOwnCardFace(t.db, u(userId))).strengths

const files = new Map<string, Uint8Array>()
let failDeletes = false
const storage: Storage = {
  put: async (key, bytes) => void files.set(key, bytes),
  get: async (key) => {
    const bytes = files.get(key)
    return bytes ? { bytes, contentType: 'image/webp' } : null
  },
  delete: async (key) => {
    if (failDeletes) throw new Error('storage is away')
    files.delete(key)
  },
  url: (key) => `https://files.test/${key}`,
}

beforeAll(async () => {
  t = await createTestDb()
  organiser = await seedUser(t, 'Organiser')
  P = []
  for (let i = 0; i < 7; i++) P.push(await withCard(`Player ${i}`))
  noCard = await seedUser(t, 'NoCard')
  outsider = await withCard('Outsider')
})
afterAll(async () => {
  await t?.close()
})

describe('choosing after a game', () => {
  let game: string

  test('nothing to choose before the game was played; an outsider learns nothing', async () => {
    game = await playedGame(100, [...P, noCard])
    const before = await see(P[0]!, game, 101)
    expect(before).toMatchObject({ open: false, closesAt: null, people: [], hasCard: true })
    await expect(
      card.pickGameStrengths(t.db, u(P[0]!), game, game, { skills: ['smash'] }, at(101)),
    ).rejects.toMatchObject({ problemCode: 'match_not_played' })
    await expect(see(outsider, game, 101)).rejects.toMatchObject({ code: 'not_found' })
    await sweep(103)
  })

  test('people with a card who were there, the caller aside; three of them at most', async () => {
    const view = await see(P[0]!, game, 104)
    expect(view.open).toBe(true)
    expect(view.closesAt).toBe(at(102 + 72).toISOString())
    expect(view.people.map((p) => p.displayName).sort()).toEqual(
      [1, 2, 3, 4, 5, 6].map((i) => `Player ${i}`),
    )
    for (const i of [1, 2, 3]) await pick(P[0]!, game, `Player ${i}`, ['smash'], 104)
    expect((await see(P[0]!, game, 104)).peopleLeft).toBe(0)
    await expect(pick(P[0]!, game, 'Player 4', ['smash'], 104)).rejects.toMatchObject({
      problemCode: 'rating_cap_reached',
    })
    // Changing one of the three is no fourth; taking one back makes room.
    await pick(P[0]!, game, 'Player 1', ['serve', 'stamina'], 105)
    const back = await pick(P[0]!, game, 'Player 3', [], 105)
    expect(back.peopleLeft).toBe(1)
    expect(back.people.find((p) => p.displayName === 'Player 1')!.skills).toEqual([
      'serve',
      'stamina',
    ])
  })

  test('refused: a skill of another sport, three skills, no card, somebody who was not there', async () => {
    await expect(pick(P[1]!, game, 'Player 0', ['forehand'], 105)).rejects.toMatchObject({
      problemCode: 'skill_not_of_sport',
    })
    await expect(
      pick(P[1]!, game, 'Player 0', ['smash', 'serve', 'stamina'], 105),
    ).rejects.toThrow()
    await expect(pick(noCard, game, 'Player 0', ['smash'], 105)).rejects.toMatchObject({
      problemCode: 'profile_required',
    })
    await expect(
      card.pickGameStrengths(t.db, u(P[1]!), game, game, { skills: ['smash'] }, at(105)),
    ).rejects.toMatchObject({ problemCode: 'player_not_rateable' })
    await expect(
      card.pickGameStrengths(t.db, u(outsider), game, game, { skills: ['smash'] }, at(105)),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('a no-show can neither choose nor be chosen, and what was chosen for them is dropped', async () => {
    const [place] = (
      await t.raw.execute(
        sql`select id from game_places where game_id = ${game} and user_id = ${P[6]!}`,
      )
    ).rows as { id: string }[]
    await pick(P[5]!, game, 'Player 6', ['smash'], 105)
    await markGameNoShow(t.db, u(organiser), game, place!.id, at(106))
    expect((await see(P[1]!, game, 106)).people.map((p) => p.displayName)).not.toContain('Player 6')
    const theirs = await see(P[6]!, game, 106)
    expect(theirs).toMatchObject({ open: false, people: [] })
    await expect(
      card.pickGameStrengths(t.db, u(P[6]!), game, place!.id, { skills: ['smash'] }, at(106)),
    ).rejects.toMatchObject({ problemCode: 'not_a_confirmed_participant' })
  })

  test('it is on the list of open ones until the window closes', async () => {
    const mine = await card.listOpenStrengths(t.db, u(P[0]!), at(106))
    expect(mine.items).toEqual([
      expect.objectContaining({ source: 'game', id: game, started: true }),
    ])
    const theirs = await card.listOpenStrengths(t.db, u(P[2]!), at(106))
    expect(theirs.items).toEqual([expect.objectContaining({ id: game, started: false })])
    expect((await card.listOpenStrengths(t.db, u(outsider), at(106))).items).toEqual([])
    expect((await card.listOpenStrengths(t.db, u(P[0]!), at(175))).items).toEqual([])
    await expect(pick(P[0]!, game, 'Player 1', ['smash'], 175)).rejects.toMatchObject({
      problemCode: 'rating_window_closed',
    })
  })
})

describe('the batch', () => {
  let second: string
  let third: string

  test('waits until people have played twice, then until three of them chose', async () => {
    // Player 0 has chosen for Player 1 and 2 in the first game; two more choose for Player 1.
    await refresh(23 + 24 * 8)
    expect(await t.raw.select().from(playerStrengths)).toEqual([])
    second = await playedGame(240, P.slice(0, 6))
    await sweep(243)
    await pick(P[2]!, second, 'Player 1', ['smash'], 244)
    await pick(P[3]!, second, 'Player 1', ['smash', 'serve'], 244)
    await pick(P[3]!, second, 'Player 2', ['smash'], 244)
    // Everybody has played twice now, but the window of the second game is open.
    const early = await refresh(245)
    expect(early.strengthsRevealed).toBe(0)
    // Closed at hour 314; the next batch is hour 335 (06:00 in Vietnam).
    expect((await refresh(334)).strengthsRevealed).toBe(0)
    expect(await numbers(P[1]!)).toEqual([])
    expect((await refresh(335)).strengthsRevealed).toBe(3)
    const [s] = await numbers(P[1]!)
    expect(s!.sport).toBe('badminton')
    expect(Object.fromEntries(s!.skills.map((k) => [k.id, k.score]))).toEqual({
      smash: 60,
      movement: 50,
      net_drop: 50,
      reflexes: 50,
      stamina: 55,
      serve: 60,
    })
    expect(s!.score).toBe(58)
    // Two people chose for Player 2: those choices keep waiting, and nothing is shown.
    expect(await numbers(P[2]!)).toEqual([])
    const [left] = (
      await t.raw.execute(
        sql`select count(*)::int as n from player_strength_picks where revealed_at is null`,
      )
    ).rows as { n: number }[]
    expect(left!.n).toBe(2)
  })

  test('the choice for the no-show is gone', async () => {
    const rows = await t.raw
      .select()
      .from(playerStrengthPicks)
      .where(eq(playerStrengthPicks.rateeUserId, P[6]!))
    expect(rows).toEqual([])
  })

  test('at most one batch a day; the same people again do not raise a number', async () => {
    third = await playedGame(400, P.slice(0, 6))
    await sweep(403)
    for (const i of [0, 2, 3]) await pick(P[i]!, third, 'Player 1', ['smash'], 404)
    // Player 5 makes Player 2 ready as well.
    await pick(P[5]!, third, 'Player 2', ['serve'], 404)
    expect((await refresh(480)).strengthsRevealed).toBe(6)
    expect((await refresh(481)).strengthsRevealed).toBe(0)
    const [s] = await numbers(P[1]!)
    // Player 0 is new for the smash: three different people now, not five choices.
    expect(s!.skills.find((k) => k.id === 'smash')!.score).toBe(63)
    expect(s!.skills.find((k) => k.id === 'serve')!.score).toBe(60)
    expect((await numbers(P[2]!))[0]!.sport).toBe('badminton')
  })

  test('what was counted cannot be changed or taken back by its author', async () => {
    const changed = await withUser(t.db, u(P[0]!), (tx) =>
      tx
        .update(playerStrengthPicks)
        .set({ skills: ['serve'] })
        .where(eq(playerStrengthPicks.raterUserId, P[0]!))
        .returning({ id: playerStrengthPicks.id }),
    )
    expect(changed).toEqual([])
    const deleted = await withUser(t.db, u(P[0]!), (tx) =>
      tx.delete(playerStrengthPicks).returning({ id: playerStrengthPicks.id }),
    )
    expect(deleted).toEqual([])
  })

  test('nobody reads who chose what: not the chosen person, not another player', async () => {
    for (const who of [P[1]!, outsider]) {
      const rows = await withUser(t.db, u(who), (tx) => tx.select().from(playerStrengthPicks))
      expect(rows.filter((r) => r.raterUserId !== who)).toEqual([])
    }
    // Nor somebody else's numbers and progress, without the slug of a public card.
    const others = await withUser(t.db, u(outsider), async (tx) => [
      ...(await tx.select().from(playerStrengths)),
      ...(await tx.select().from(playerDesignProgress)).filter((r) => r.userId !== outsider),
    ])
    expect(others).toEqual([])
    // A choice in somebody else's name is refused by the row rules.
    await expect(
      withUser(t.db, u(outsider), (tx) =>
        tx.insert(playerStrengthPicks).values({
          source: 'game',
          gameId: third,
          sport: 'badminton',
          raterUserId: P[1]!,
          rateeUserId: P[2]!,
          skills: ['smash'],
          closesAt: at(500),
        }),
      ),
    ).rejects.toThrow()
  })

  test('the export holds what they chose and only numbers of what others chose', async () => {
    const data = await card.exportPlayerData(t.db, u(P[3]!), at(500))
    expect(data.strengthsGiven.map((g) => [g.displayName, g.skills])).toEqual([
      ['Player 1', ['smash', 'serve']],
      ['Player 2', ['smash']],
      ['Player 1', ['smash']],
    ])
    const theirs = JSON.stringify(await card.exportPlayerData(t.db, u(P[1]!), at(500)))
    for (const i of [0, 2, 3, 5]) expect(theirs).not.toContain(P[i]!)
  })

  test('deleting a card takes no number from anybody, and everything of its own', async () => {
    const before = await numbers(P[1]!)
    await pick(P[3]!, third, 'Player 4', ['smash'], 470)
    await card.deletePlayerProfile(t.db, u(P[3]!), at(500))
    await card.runPlayerStatsRefresh(t.db, at(600))
    expect(await numbers(P[1]!)).toEqual(before)
    const kept = await t.raw
      .select()
      .from(playerStrengthResiduals)
      .where(eq(playerStrengthResiduals.userId, P[1]!))
    expect(kept).toEqual([
      expect.objectContaining({ raters: 1, counts: { smash: 1, serve: 1 }, sport: 'badminton' }),
    ])
    const named = await t.raw.execute(
      sql`select 1 from player_strength_picks where rater_user_id = ${P[3]!} or ratee_user_id = ${P[3]!}`,
    )
    expect(named.rows).toEqual([])
    // The chosen one leaves: numbers, residuals and progress go.
    await card.deletePlayerProfile(t.db, u(P[1]!), at(601))
    for (const table of [playerStrengths, playerStrengthResiduals, playerDesignProgress]) {
      const rows = await t.raw.select().from(table).where(eq(table.userId, P[1]!))
      expect(rows).toEqual([])
    }
  })
})

describe('choosing after a match between clubs', () => {
  test('both rosters confirmed first; a third club finds nothing', async () => {
    const clubs: { id: string; admin: string; players: string[] }[] = []
    for (const name of ['North', 'South', 'East']) {
      const admin = await withCard(`${name} 0`)
      const id = await seedClub(t, `${name} FC`, admin)
      const players = [admin]
      for (let i = 1; i < 6; i++) {
        const p = await withCard(`${name} ${i}`)
        await seedMember(t, id, p)
        players.push(p)
      }
      clubs.push({ id, admin, players })
    }
    const [N, S, E] = clubs as [(typeof clubs)[0], (typeof clubs)[0], (typeof clubs)[0]]
    const adm = (c: typeof N) => ctxOf(c.id, c.admin, 'admin')
    const mem = (c: typeof N, i: number) => ctxOf(c.id, c.players[i]!, 'member')
    const d = await m.createMatchPost(
      t.db,
      adm(N),
      {
        venueName: 'Pitch 1',
        startsAt: at(700).toISOString(),
        endsAt: at(701.5).toISOString(),
        pitchType: 'five_a_side',
        levelMin: 1,
        levelMax: 5,
        feeSplit: 'split_even',
        depositAmount: 0,
      },
      at(600),
    )
    await m.openMatchPost(t.db, adm(N), d.id, at(600))
    await m.acceptMatchPost(t.db, adm(S), d.shareToken, at(601))
    const score = { outcome: 'played' as const, hostScore: 3, guestScore: 1 }
    await m.reportMatchResult(t.db, adm(N), d.id, score, at(702))
    await m.reportMatchResult(t.db, adm(S), d.id, score, at(702))
    const early = await card.getMatchStrengths(t.db, mem(N, 1), d.id, at(703))
    expect(early).toMatchObject({ open: false, closesAt: null, people: [] })
    for (const c of [N, S])
      await card.submitMatchRoster(
        t.db,
        adm(c),
        d.id,
        {
          entries: c.players.map((userId, i) => ({
            userId,
            attendance: i === 5 ? ('no_show' as const) : ('played' as const),
          })),
        },
        at(703),
      )
    const yes = { action: 'confirm' as const, version: 1 }
    await card.answerOpponentRoster(t.db, adm(N), d.id, yes, at(704))
    await card.answerOpponentRoster(t.db, adm(S), d.id, yes, at(705))

    const view = await card.getMatchStrengths(t.db, mem(N, 1), d.id, at(706))
    expect(view).toMatchObject({ open: true, closesAt: at(705 + 72).toISOString() })
    expect(view.people.map((p) => [p.displayName, p.relation]).sort()).toEqual(
      [
        ...[0, 2, 3, 4].map((i) => [`North ${i}`, 'teammate']),
        ...[0, 1, 2, 3, 4].map((i) => [`South ${i}`, 'opponent']),
      ].sort(),
    )
    const rival = view.people.find((p) => p.displayName === 'South 2')!
    const after = await card.pickMatchStrengths(
      t.db,
      mem(N, 1),
      d.id,
      rival.id,
      { skills: ['pace', 'finishing'] },
      at(706),
    )
    expect(after.people.find((p) => p.id === rival.id)!.skills).toEqual(['pace', 'finishing'])
    expect((await card.listOpenStrengths(t.db, u(N.players[1]!), at(706))).items).toEqual([
      expect.objectContaining({ source: 'match', id: d.id, clubId: N.id, started: true }),
    ])
    // Club A never reaches a match of clubs B and C.
    await expect(card.getMatchStrengths(t.db, mem(E, 1), d.id, at(706))).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(
      card.pickMatchStrengths(t.db, mem(E, 1), d.id, rival.id, { skills: ['pace'] }, at(706)),
    ).rejects.toMatchObject({ code: 'not_found' })
    // The absent one was not there.
    await expect(
      card.pickMatchStrengths(t.db, mem(N, 5), d.id, rival.id, { skills: ['pace'] }, at(706)),
    ).rejects.toMatchObject({ problemCode: 'not_a_confirmed_participant' })
  })
})

describe('designs and colour', () => {
  test('a design has to be earned, whatever the client says; what is earned stays', async () => {
    const me = await withCard('Night Player')
    await refresh(800)
    const start = await card.getOwnCardFace(t.db, u(me))
    expect(start).toMatchObject({ design: 'home_ground', colour: null, photo: null, strengths: [] })
    expect(start.designs.filter((d) => d.earned).map((d) => d.id)).toEqual(['home_ground'])
    await expect(
      card.setCardLook(t.db, u(me), { design: 'floodlights' }, at(800)),
    ).rejects.toMatchObject({ problemCode: 'design_not_earned', code: 'forbidden' })
    // Ten games at 19:00 in Vietnam (12:00 UTC), one a day.
    for (let i = 0; i < 10; i++) await playedGame(900 + i * 24, [me])
    await sweep(1150)
    await refresh(1151)
    const face = await card.setCardLook(
      t.db,
      u(me),
      { design: 'floodlights', colour: { hue: 200, depth: 55 } },
      at(1151),
    )
    expect(face).toMatchObject({ design: 'floodlights', colour: { hue: 200, depth: 55 } })
    expect(face.designs.find((d) => d.id === 'hundred')).toEqual({
      id: 'hundred',
      earned: false,
      have: 10,
      need: 100,
    })
    // A corrected record does not take a design away.
    await t.raw.execute(sql`update game_places set state = 'no_show' where user_id = ${me}`)
    await t.raw.execute(sql`insert into player_stats_queue (id, kind, subject_id)
      values (gen_random_uuid(), 'player', ${me})`)
    await refresh(1152)
    expect((await card.getOwnCardFace(t.db, u(me))).designs[1]!.earned).toBe(true)
    expect((await card.setCardLook(t.db, u(me), { colour: null }, at(1152))).colour).toBeNull()
  })

  test('wards really played in count towards one design, each once', async () => {
    await replaceMapAreas(t.db, {
      version: 'osm-a-f1',
      areas: [
        squareArea('79', { at: [10.7, 106.6], side: 0.3 }),
        squareArea('27000', { at: [10.7, 106.6] }),
        squareArea('27001', { at: [10.7, 106.7] }),
      ],
    })
    const me = await withCard('Around Player')
    const [one, two] = [
      { lat: 10.72, lng: 106.62 },
      { lat: 10.72, lng: 106.72 },
    ]
    for (const [i, where] of [one, two, two].entries())
      await playedGame(1300 + i * 24, [me], 'badminton', where)
    await sweep(1400)
    await refresh(1401)
    const { designs } = await card.getOwnCardFace(t.db, u(me))
    expect(designs.find((d) => d.id === 'around_town')).toMatchObject({ earned: false, have: 2 })
  })

  test('only a hue and a depth, never CSS', async () => {
    for (const colour of [{ hue: 360, depth: 50 }, { hue: 10, depth: 20 }, 'red', { css: 'red' }])
      await expect(
        card.setCardLook(t.db, u(outsider), { colour } as never, at(1200)),
      ).rejects.toThrow()
    await expect(card.setCardLook(t.db, u(noCard), {}, at(1200))).rejects.toMatchObject({
      problemCode: 'profile_required',
    })
  })
})

describe('pictures', () => {
  const at0 = 1300
  const jpeg = (w = 444, h = 600) =>
    sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 90, b: 40 } } })
      .withExif({
        IFD0: { Artist: 'SECRET-ARTIST' },
        IFD3: { GPSLatitude: '10/1 46/1 0/1', GPSLatitudeRef: 'N' },
      })
      .jpeg()
      .toBuffer()
  const input = async (over: Partial<CardPhotoInput> = {}): Promise<CardPhotoInput> => ({
    data: (await jpeg()).toString('base64'),
    cutout: false,
    ...over,
  })
  let owner: string
  let slug: string

  beforeAll(async () => {
    owner = await withCard('Owner')
    slug = (await card.setCardVisibility(t.db, u(owner), { visibility: 'public' }, at(at0)))
      .shareSlug!
  })
  const publicFace = async () => (await card.getPublicPlayerCard(t.db, slug, at(at0))).face

  test('only pixels are stored: no place, no name, whatever the original carried', async () => {
    const original = await jpeg()
    expect((await sharp(original).metadata()).exif).toBeDefined()
    const face = await card.setCardPhoto(t.db, storage, u(owner), await input(), at(at0))
    expect(files.size).toBe(1)
    const [[key, bytes]] = [...files] as [[string, Uint8Array]]
    const meta = await sharp(bytes).metadata()
    expect(meta).toMatchObject({ format: 'webp', width: 444, height: 600 })
    expect(meta.exif ?? meta.xmp ?? meta.iptc ?? meta.icc).toBeUndefined()
    expect(Buffer.from(bytes).includes('SECRET-ARTIST')).toBe(false)
    // Its key is random and leaves the server nowhere.
    expect(key).toMatch(/^card-photos\/[0-9a-f-]{36}\.webp$/)
    expect(JSON.stringify([face, await publicFace()])).not.toContain(key.slice(12, 48))
    expect(await card.getPublicCardPhoto(t.db, storage, slug)).toEqual(bytes)
    expect(await card.getOwnCardPhoto(t.db, storage, u(owner))).toEqual(bytes)
  })

  test('a cut-out keeps its transparency', async () => {
    const png = await sharp({
      create: { width: 300, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer()
    const position = { x: 0.25, y: 0, zoom: 1.5 }
    const data = png.toString('base64')
    const face = await card.setCardPhoto(
      t.db,
      storage,
      u(owner),
      { data, cutout: true, position },
      at(at0 + 1),
    )
    expect(face.photo).toMatchObject({ cutout: true, position, width: 300, height: 400 })
    // The one it replaced is gone from storage.
    expect(files.size).toBe(1)
    const [bytes] = [...files.values()]
    const stats = await sharp(bytes!).stats()
    expect(stats.isOpaque).toBe(false)
  })

  test('refused: not a picture, a broken one, too small, too many pixels', async () => {
    const before = [...files.keys()]
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>')
    const broken = (await jpeg()).subarray(0, 300)
    const huge = await sharp({
      create: { width: 6000, height: 5000, channels: 3, background: '#000' },
    })
      .png()
      .toBuffer()
    for (const bytes of [svg, broken, await jpeg(100, 100), huge])
      await expect(
        card.setCardPhoto(
          t.db,
          storage,
          u(owner),
          { data: bytes.toString('base64'), cutout: false },
          at(at0 + 2),
        ),
      ).rejects.toMatchObject({ code: 'validation_failed' })
    expect([...files.keys()]).toEqual(before)
  })

  test('a file that cannot be deleted now stays on the list and goes later', async () => {
    failDeletes = true
    await card.setCardPhoto(t.db, storage, u(owner), await input(), at(at0 + 3))
    failDeletes = false
    expect(files.size).toBe(2)
    expect((await card.purgeCardPhotos(t.db, storage, at(at0 + 3))).failed).toBe(0)
    expect(files.size).toBe(1)
    // The note made before every upload falls due and sees that the picture is in use.
    expect(await card.purgeCardPhotos(t.db, storage, at(at0 + 10))).toEqual({
      deleted: 0,
      failed: 0,
    })
    expect(files.size).toBe(1)
    expect(await t.raw.select().from(playerPhotoDeletions)).toEqual([])
  })

  test('a private card shows its picture to its owner only', async () => {
    await card.setCardVisibility(t.db, u(owner), { visibility: 'private' }, at(at0 + 11))
    await expect(card.getPublicCardPhoto(t.db, storage, slug)).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(
      card.reportCardPhoto(t.db, u(outsider), slug, { reason: 'offensive' }, at(at0 + 11)),
    ).rejects.toMatchObject({ code: 'not_found' })
    expect((await card.getOwnCardPhoto(t.db, storage, u(owner))).length).toBeGreaterThan(0)
    await card.setCardVisibility(t.db, u(owner), { visibility: 'public' }, at(at0 + 11))
  })

  test('a report hides it until it was looked at; once kept, reports hide it no more', async () => {
    const report = (who: string, h: number) =>
      card.reportCardPhoto(t.db, u(who), slug, { reason: 'not_the_player' }, at(at0 + h))
    await report(outsider, 12)
    expect((await publicFace()).photo).toBeNull()
    await expect(card.getPublicCardPhoto(t.db, storage, slug)).rejects.toMatchObject({
      code: 'not_found',
    })
    const own = await card.getOwnCardFace(t.db, u(owner))
    expect(own.photoHidden).toBe(true)
    expect(own.photo).not.toBeNull()
    // No player reads reports, not even about themselves; the export names no reporter.
    await expect(
      withUser(t.db, u(owner), (tx) => tx.select().from(playerPhotoReports)),
    ).rejects.toThrow()
    const data = await card.exportPlayerData(t.db, u(owner), at(at0 + 12), undefined, storage)
    expect(data.look.photoReports).toEqual([
      { reason: 'not_the_player', reportedAt: at(at0 + 12).toISOString() },
    ])
    expect(data.look.photo!.data).not.toBeNull()
    expect(JSON.stringify(data)).not.toContain(outsider)

    const [waiting] = await card.listReportedPhotos(t.db)
    expect(waiting).toMatchObject({ displayName: 'Owner', reasons: ['not_the_player'] })
    const op = { id: 'op-1' }
    await card.decideReportedPhoto(
      t.db,
      storage,
      op,
      waiting!.id,
      { decision: 'keep' },
      at(at0 + 13),
    )
    expect((await publicFace()).photo).not.toBeNull()
    await report(P[0]!, 14)
    expect((await publicFace()).photo).not.toBeNull()
    expect(await card.listReportedPhotos(t.db)).toEqual([])
    await expect(
      card.decideReportedPhoto(t.db, storage, op, waiting!.id, { decision: 'keep' }, at(at0 + 14)),
    ).rejects.toMatchObject({ problemCode: 'report_not_open' })
    // A new picture is a new question.
    await card.setCardPhoto(t.db, storage, u(owner), await input(), at(at0 + 15))
    await report(outsider, 16)
    const [again] = await card.listReportedPhotos(t.db)
    await card.decideReportedPhoto(
      t.db,
      storage,
      op,
      again!.id,
      { decision: 'remove' },
      at(at0 + 17),
    )
    expect(files.size).toBe(0)
    expect(await card.getOwnCardFace(t.db, u(owner))).toMatchObject({
      photo: null,
      photoHidden: false,
    })
  })

  test('taken off by the owner, or gone with the card', async () => {
    await card.setCardPhoto(t.db, storage, u(owner), await input(), at(at0 + 18))
    expect((await card.deleteCardPhoto(t.db, storage, u(owner), at(at0 + 19))).photo).toBeNull()
    expect(files.size).toBe(0)
    await card.setCardPhoto(t.db, storage, u(owner), await input(), at(at0 + 20))
    await card.deletePlayerProfile(t.db, u(owner), at(at0 + 21))
    await card.purgeCardPhotos(t.db, storage, at(at0 + 21))
    expect(files.size).toBe(0)
    const looks = await t.raw
      .select()
      .from(playerCardLooks)
      .where(eq(playerCardLooks.userId, owner))
    expect(looks).toEqual([])
  })
})
