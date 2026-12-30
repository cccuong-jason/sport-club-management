/**
 * A player's sports (ADR 0070): what the migration copies and leaves, positions by sport with one
 * home, who may read them, the counts by sport, export and erasure.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { PLAYER_CARD_TERMS_VERSION } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub, withUser, type Database } from '../src/db/client'
import { MIGRATIONS_FOLDER, migratePglite } from '../src/db/migrate'
import { pgliteExtensions } from '../src/db/pglite'
import { playerProfiles, playerReputations } from '../src/db/player-card-schema'
import { playerSportPositions, playerSportReputations } from '../src/db/player-sports-schema'
import * as schema from '../src/db/schema'
import { createGame, joinGame, markGameNoShow, getGame, runGameSweep } from '../src/games'
import {
  deletePlayerProfile,
  drainPlayerStatsQueue,
  exportPlayerData,
  getOwnPlayerCard,
  getPublicPlayerCard,
  rebuildPlayerStats,
  setCardVisibility,
  upsertPlayerProfile,
} from '../src/player-card'
import { getPlayerPreferences, savePlayerPreferences } from '../src/player-preferences'
import { getPlayerSports, savePlayerPositions, setPlayerSport } from '../src/player-sports'
import { getMember, listMembers } from '../src/repositories'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-06-01T01:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const me = (userId: string) => ({ userId })
const cardInput = (over: object = {}) => ({
  displayName: 'Somebody',
  acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
  ...over,
})

beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t?.close()
})

const rowsOf = (userId: string) =>
  t.raw
    .select({
      sport: playerSportPositions.sport,
      positions: playerSportPositions.positions,
      shared: playerSportPositions.shared,
    })
    .from(playerSportPositions)
    .where(eq(playerSportPositions.userId, userId))
    .orderBy(playerSportPositions.sport)

describe('moving what was there', () => {
  test('football lists are copied whole and private; free text and the old column stay', async () => {
    // Everything up to 0070, then people as the running version left them, then the rest.
    const folder = mkdtempSync(join(tmpdir(), 'scm-migrations-'))
    const client = new PGlite({ extensions: await pgliteExtensions() })
    try {
      await client.exec('set search_path to "$user", public, extensions')
      const raw = drizzle(client, { schema })
      cpSync(MIGRATIONS_FOLDER, folder, { recursive: true })
      const journal = join(folder, 'meta/_journal.json')
      const all = JSON.parse(readFileSync(journal, 'utf8')) as { entries: { idx: number }[] }
      const before = { ...all, entries: all.entries.filter((e) => e.idx <= 70) }
      writeFileSync(journal, JSON.stringify(before))
      const db = raw as unknown as Database
      const opts = { extensionsSchema: 'extensions' }
      await migratePglite(db, { ...opts, migrationsFolder: folder })

      const free = 'Striker / left back, sometimes keeper'
      const ids: string[] = []
      for (const [name, position] of [
        ['One', free],
        ['Two', null],
        ['Three', 'GK'],
      ] as const) {
        const [u] = await raw
          .insert(schema.users)
          .values({ name, email: `${name}@example.test`, position })
          .returning({ id: schema.users.id })
        ids.push(u!.id)
      }
      for (const [i, positions] of [['FWD', 'MID'], ['GK']].entries())
        await raw.insert(playerProfiles).values({
          userId: ids[i]!,
          displayName: 'Card',
          positions,
          termsVersion: '1',
          consentedAt: T0,
        })

      // A login that owns the tables but is no superuser: row security must not hide the rows.
      await client.exec(
        'create role plain_owner nologin; grant create on schema public to plain_owner; alter table player_profiles owner to plain_owner',
      )
      await migratePglite(db, opts)
      const copied = await raw.select().from(playerSportPositions)
      expect(copied.map((r) => [r.userId, r.sport, r.positions, r.shared]).sort()).toEqual(
        [
          [ids[0], 'football', ['FWD', 'MID'], false],
          [ids[1], 'football', ['GK'], false],
        ].sort(),
      )
      const people = await raw.select({ position: schema.users.position }).from(schema.users)
      expect(people.map((p) => p.position)).toEqual([free, null, 'GK'])
      const cards = await raw.select({ positions: playerProfiles.positions }).from(playerProfiles)
      expect(cards.map((c) => c.positions)).toEqual([['FWD', 'MID'], ['GK']])

      // The copy itself, once more, as that login.
      const text = readFileSync(join(MIGRATIONS_FOLDER, '0072_player_sports_rls.sql'), 'utf8')
      const copy = text
        .split('--> statement-breakpoint')
        .find((s) => s.includes('INSERT INTO player_sport_positions'))!
      await client.exec(
        'delete from player_sport_positions; alter table player_sport_positions disable row level security; alter table player_sport_positions owner to plain_owner; grant select on users to plain_owner; grant execute on function app_user_id(), app_card_slug() to plain_owner; set role plain_owner',
      )
      await client.exec(copy)
      expect((await client.query('select 1 from player_sport_positions')).rows).toHaveLength(0)
      await client.exec('alter table player_profiles no force row level security')
      await client.exec(copy)
      expect((await client.query('select 1 from player_sport_positions')).rows).toHaveLength(2)

      // Whoever migrated from a card starts there.
      await client.exec('reset role')
      const view = await getPlayerSports(db, { userId: ids[0]! })
      expect(view.sports[0]).toMatchObject({ positions: ['FWD', 'MID'], positionShared: false })
    } finally {
      await client.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

describe('positions have one home', () => {
  test('saved by sport; the football one is the card’s too, both ways', async () => {
    const u = await seedUser(t, 'OneHome')
    await savePlayerPositions(t.db, me(u), [
      { sport: 'football', positions: ['DEF'] },
      { sport: 'volleyball', positions: ['libero'] },
    ])
    // A card made later takes over what is there.
    const card = await upsertPlayerProfile(t.db, me(u), cardInput(), T0)
    expect(card.profile.positions).toEqual(['DEF'])
    await savePlayerPositions(t.db, me(u), [{ sport: 'football', positions: ['GK'] }])
    expect((await getOwnPlayerCard(t.db, me(u))).profile.positions).toEqual(['GK'])
    // A client that writes the card writes the same row, and hides nothing the player shared.
    await upsertPlayerProfile(t.db, me(u), cardInput({ positions: ['MID', 'FWD'] }), T0)
    expect(await rowsOf(u)).toEqual([
      { sport: 'football', positions: ['MID', 'FWD'], shared: true },
      { sport: 'volleyball', positions: ['libero'], shared: true },
    ])
    // Without positions in the input nothing of them changes.
    await upsertPlayerProfile(t.db, me(u), cardInput({ displayName: 'Other name' }), T0)
    expect((await getOwnPlayerCard(t.db, me(u))).profile.positions).toEqual(['MID', 'FWD'])
    // Taken back, in both places.
    await savePlayerPositions(t.db, me(u), [{ sport: 'football', positions: [] }])
    expect((await getOwnPlayerCard(t.db, me(u))).profile.positions).toEqual([])
    expect((await rowsOf(u)).map((r) => r.sport)).toEqual(['volleyball'])
  })

  test('a card made by a version without the table still shows its positions', async () => {
    const u = await seedUser(t, 'OldVersion')
    await t.raw.insert(playerProfiles).values({
      userId: u,
      displayName: 'Old',
      positions: ['MID'],
      termsVersion: '1',
      consentedAt: T0,
    })
    expect((await getPlayerSports(t.db, me(u))).sports[0]).toMatchObject({
      sport: 'football',
      positions: ['MID'],
      positionShared: false,
    })
  })

  test('one wrong position saves none of them, in the code and in the database', async () => {
    const u = await seedUser(t, 'Wrong')
    await expect(
      savePlayerPositions(t.db, me(u), [
        { sport: 'tennis', positions: ['doubles'] },
        { sport: 'tennis', positions: ['GK'] },
      ]),
    ).rejects.toThrow()
    expect(await rowsOf(u)).toEqual([])
    await expect(
      t.raw
        .insert(playerSportPositions)
        .values({ userId: u, sport: 'tennis', positions: ['setter'] }),
    ).rejects.toThrow()
  })

  test('a sport is added once, at the end, and taken off; answers beside it stay', async () => {
    const u = await seedUser(t, 'Adder')
    await setPlayerSport(t.db, me(u), 'tennis', true)
    await savePlayerPreferences(t.db, me(u), { figure: 3 })
    await Promise.all(['badminton', 'badminton'].map((s) => setPlayerSport(t.db, me(u), s, true)))
    expect(await getPlayerPreferences(t.db, me(u))).toMatchObject({
      sports: ['tennis', 'badminton'],
      figure: 3,
    })
    await setPlayerSport(t.db, me(u), 'tennis', false)
    expect((await getPlayerSports(t.db, me(u))).sports.map((s) => s.sport)).toEqual(['badminton'])
    await expect(setPlayerSport(t.db, me(u), 'curling', true)).rejects.toThrow()
  })
})

describe('who reads a position', () => {
  test('teammates: the club’s sport, once shared; never another club', async () => {
    const [admin, mate, stranger] = [
      await seedUser(t, 'WhoAdmin'),
      await seedUser(t, 'WhoMate'),
      await seedUser(t, 'WhoStranger'),
    ]
    const club = await seedClub(t, 'Who FC', admin)
    const futsal = await seedClub(t, 'Who Futsal', admin, 'futsal')
    const other = await seedClub(t, 'Other FC', stranger)
    await seedMember(t, club, mate)
    await seedMember(t, futsal, mate)
    const seen = async (id: string) =>
      (await listMembers(t.db, ctxOf(id, admin))).find((m) => m.userId === mate)!.sportPositions

    // From a private card: only their own to see.
    await upsertPlayerProfile(t.db, me(mate), cardInput({ positions: ['FWD'] }), T0)
    expect(await seen(club)).toBeNull()
    await savePlayerPositions(t.db, me(mate), [
      { sport: 'football', positions: ['MID'] },
      { sport: 'badminton', positions: ['singles'] },
    ])
    expect(await seen(club)).toEqual({ sport: 'football', positions: ['MID'] })
    expect((await getMember(t.db, ctxOf(club, admin), mate)).sportPositions).toEqual({
      sport: 'football',
      positions: ['MID'],
    })
    expect(await seen(futsal)).toBeNull()

    // Row security alone: without any filter.
    const raw = (clubId: string, as: string) =>
      withClub(t.db, ctxOf(clubId, as), (tx) =>
        tx.select({ sport: playerSportPositions.sport }).from(playerSportPositions),
      )
    expect(await raw(club, admin)).toEqual([{ sport: 'football' }])
    expect(await raw(other, stranger)).toEqual([])
    expect(
      await withUser(t.db, me(stranger), (tx) => tx.select().from(playerSportPositions)),
    ).toEqual([])
    // Nobody writes for somebody else.
    await expect(
      withUser(t.db, me(stranger), (tx) =>
        tx
          .insert(playerSportPositions)
          .values({ userId: mate, sport: 'tennis', positions: ['singles'] }),
      ),
    ).rejects.toThrow()
    await withClub(t.db, ctxOf(club, admin, 'admin'), (tx) =>
      tx.update(playerSportPositions).set({ positions: ['GK'] }),
    )
    expect((await getPlayerSports(t.db, me(mate))).sports[0]!.positions).toEqual(['MID'])
  })
})

describe('counts by sport', () => {
  let host: string
  let player: string
  const play = async (sport: string, hour: number, absent = false) => {
    const g = await createGame(
      t.db,
      me(host),
      {
        sport,
        format: 'open_session',
        venueName: 'Hall 3',
        venueLocation: { lat: 10.78, lng: 106.7 },
        startsAt: at(hour).toISOString(),
        endsAt: at(hour + 1).toISOString(),
        capacity: 6,
      },
      T0,
    )
    await joinGame(t.db, me(player), g.id, {}, T0)
    if (absent) {
      const place = (await getGame(t.db, me(host), g.id)).places.find((p) => !p.isOrganiser)!
      await markGameNoShow(t.db, me(host), g.id, place.id, at(hour + 0.5))
    }
  }
  const counts = async () =>
    Object.fromEntries(
      (await getPlayerSports(t.db, me(player))).sports.map((s) => [
        s.sport,
        [s.matchesPlayed, s.noShows, s.showUpRate],
      ]),
    )

  test('each sport its own; together the total; a rebuild says the same', async () => {
    host = await seedUser(t, 'CountHost')
    player = await seedUser(t, 'CountPlayer')
    await upsertPlayerProfile(t.db, me(player), cardInput(), T0)
    await play('badminton', 30)
    await play('badminton', 40)
    await play('tennis', 50, true)
    await play('football', 60)
    await runGameSweep(t.db, { now: at(70) })
    await drainPlayerStatsQueue(t.db, { now: at(70) })
    const view = await getPlayerSports(t.db, me(player), ['football'])
    expect(view.main).toBe('badminton')
    expect(await counts()).toEqual({ badminton: [2, 0, 1], football: [1, 0, 1] })
    // A sport they only missed has a record, and is shown once they add it.
    await setPlayerSport(t.db, me(player), 'tennis', true)
    expect(await counts()).toMatchObject({ tennis: [0, 1, 0] })
    const total = (await getOwnPlayerCard(t.db, me(player))).reputation
    expect([total.matchesPlayed, total.noShows]).toEqual([3, 1])
    const before = await counts()
    await rebuildPlayerStats(t.db, at(71))
    expect(await counts()).toEqual(before)
  })

  test('a card counted before this existed is filled in by the next run of the job', async () => {
    await t.raw.delete(playerSportReputations).where(eq(playerSportReputations.userId, player))
    expect((await getPlayerSports(t.db, me(player))).sports.every((s) => !s.matchesPlayed)).toBe(
      true,
    )
    expect((await drainPlayerStatsQueue(t.db, { now: at(72) })).players).toBeGreaterThan(0)
    expect(await counts()).toMatchObject({ badminton: [2, 0, 1] })
    // And then there is nothing left to do.
    expect((await drainPlayerStatsQueue(t.db, { now: at(72) })).players).toBe(0)
  })

  test('nobody else reads them, a public card least of all, and only the job writes them', async () => {
    const { shareSlug } = await setCardVisibility(t.db, me(player), { visibility: 'public' })
    const open = await getPublicPlayerCard(t.db, shareSlug!, at(73))
    expect(open.reputation.matchesPlayed).toBe(3)
    expect(JSON.stringify(open)).not.toMatch(/badminton|tennis/)
    const bySlug = await t.db.transaction(async (tx) => {
      await tx.execute(sql`set local role scm_app`)
      await tx.execute(sql`select set_config('app.card_slug', ${shareSlug}, true)`)
      return [
        await tx.select().from(playerSportReputations),
        await tx.select().from(playerSportPositions),
      ]
    })
    expect(bySlug).toEqual([[], []])
    const seen = await withUser(t.db, me(host), (tx) => tx.select().from(playerSportReputations))
    expect(seen.filter((r) => r.userId === player)).toEqual([])
    await expect(
      withUser(t.db, me(player), (tx) =>
        tx.update(playerSportReputations).set({ matchesPlayed: 250 }),
      ),
    ).rejects.toThrow()
  })

  test('exported with the rest; the card goes with its counts, a shared position stays', async () => {
    await savePlayerPositions(t.db, me(player), [{ sport: 'badminton', positions: ['doubles'] }])
    await upsertPlayerProfile(t.db, me(player), cardInput({ positions: ['GK'] }), T0)
    const data = await exportPlayerData(t.db, me(player), at(74))
    expect(data.sports.map((s) => [s.sport, s.positions, s.matchesPlayed, s.noShows])).toEqual([
      ['badminton', ['doubles'], 2, 0],
      ['football', ['GK'], 1, 0],
      ['tennis', [], 0, 1],
    ])
    await deletePlayerProfile(t.db, me(player), at(75))
    expect(await rowsOf(player)).toEqual([
      { sport: 'badminton', positions: ['doubles'], shared: true },
    ])
    const left = await t.raw
      .select()
      .from(playerSportReputations)
      .where(and(eq(playerSportReputations.userId, player)))
    expect(left).toEqual([])
    expect(
      await t.raw.select().from(playerReputations).where(eq(playerReputations.userId, player)),
    ).toEqual([])
  })
})
