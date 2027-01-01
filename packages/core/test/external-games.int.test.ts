/**
 * Games from other sites (ADR 0074) on a real Postgres: the switch, what never appears, pages
 * and filters, who may write, and that no list of our own games knows the table.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ExternalGameList,
  GamePinQuery,
  OpenGameQuery,
  type ExternalGame,
  type ExternalGameQuery,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { withCrawler } from '../src/crawler'
import { withClub } from '../src/db/client'
import { externalGames } from '../src/db/external-games-schema'
import { DB_ROLES } from '../src/db/portability'
import { configVersions } from '../src/db/ops-portal-schema'
import { withDiscoveryReader } from '../src/discovery/repository/tx'
import {
  deleteEndedExternalGames,
  EXTERNAL_GAME_MAX_AGE_MINUTES,
  externalGamesEnabled,
  knownExternalGames,
  listExternalGames,
  matchExternalGameVenues,
  saveExternalGames,
  setExternalGamesEnabled,
  type PlacedExternalGame,
} from '../src/external-games'
import { searchOpenFeed, searchOpenGamePins, searchOpenGames } from '../src/games'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const MIN = 60_000
const H = 60 * MIN
const NOW = new Date('2030-03-01T00:00:00.000Z')
const at = (ms: number) => new Date(NOW.getTime() + ms)
const vn = (d: Date) => new Date(d.getTime() + 7 * H).toISOString().replace(/\.\d+Z$/, '+07:00')
const url = (id: string) => `https://site.test/games/${id}`
const owner = { kind: 'cli', name: 'test', role: 'admin' } as const

const game = (id: string, startMs = 24 * H, over: Partial<ExternalGame> = {}): ExternalGame => ({
  source: 'site',
  sourceName: 'Site',
  sourceUrl: url(id),
  sport: 'badminton',
  startsAt: vn(at(startMs)),
  endsAt: vn(at(startMs + 2 * H)),
  venueName: 'Riverside',
  area: { ward: 'Ward A', district: 'Go Vap', province: 'Ho Chi Minh' },
  level: 'Beginner',
  price: { minVnd: 50_000, maxVnd: 70_000 },
  freePlaces: 4,
  ...over,
})
const placed = (g: ExternalGame, over: Partial<PlacedExternalGame> = {}): PlacedExternalGame => ({
  game: g,
  provinceId: 'ho-chi-minh-city',
  venueId: null,
  ...over,
})
const save = (games: PlacedExternalGame[], readAt = NOW, gone: string[] = []) =>
  saveExternalGames(t.db, { source: 'site', games, gone, readAt })
const list = (q: ExternalGameQuery = {}, now = NOW) => listExternalGames(t.db, q, now)
const urls = async (q: ExternalGameQuery = {}, now = NOW) =>
  (await list(q, now)).items.map((g) => g.sourceUrl)

beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})
beforeEach(async () => {
  await t.raw.delete(externalGames)
  await setExternalGamesEnabled(t.db, owner, true)
})

describe('the switch', () => {
  test('is off until somebody turns it on, and off hides the games at once', async () => {
    await t.raw.delete(configVersions)
    await save([placed(game('a'))])
    expect(await externalGamesEnabled(t.db)).toBe(false)
    expect(await list()).toEqual({ items: [], nextCursor: null })
    expect(await setExternalGamesEnabled(t.db, owner, true)).toBe(true)
    expect(await setExternalGamesEnabled(t.db, owner, true)).toBe(false)
    expect(await urls()).toEqual([url('a')])
    expect(await setExternalGamesEnabled(t.db, owner, false)).toBe(true)
    expect(await urls()).toEqual([])
  })

  test('a stored value we cannot read is off', async () => {
    await t.raw.insert(configVersions).values({
      module: 'external_games',
      version: 1000,
      overrides: { enabled: 'yes' },
      kind: 'publish',
      note: '',
      createdBy: 'cli:test',
    })
    expect(await externalGamesEnabled(t.db)).toBe(false)
    await t.raw.delete(configVersions)
  })
})

describe('what is stored', () => {
  test('the facts come back as they were read, with an id and the read time', async () => {
    await save([placed(game('a'))])
    const res = ExternalGameList.parse(await list())
    expect(res.items).toEqual([
      { ...game('a'), id: expect.any(String), venueSlug: null, readAt: vn(NOW) },
    ])
    expect(await knownExternalGames(t.db, 'site', NOW)).toEqual([game('a')])
    const bare = game('b', 24 * H, {
      venueName: null,
      area: { ward: null, district: null, province: null },
      level: null,
      price: null,
      freePlaces: null,
    })
    await save([placed(bare, { provinceId: null })])
    expect((await list()).items).toContainEqual(expect.objectContaining(bare))
  })

  test('there is no column for a title, a person, a contact, a picture or a note', async () => {
    const { rows } = await t.client.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'external_games'`,
    )
    expect(rows.map((r) => r.column_name).sort()).toEqual(
      [
        'id',
        'source',
        'source_name',
        'source_url',
        'sport',
        'starts_at',
        'ends_at',
        'venue_name',
        'ward',
        'district',
        'province',
        'province_id',
        'level',
        'price_min_vnd',
        'price_max_vnd',
        'free_places',
        'venue_id',
        'read_at',
      ].sort(),
    )
  })

  test.each(['title', 'hostName', 'phone', 'image', 'note'])(
    'a game that carries %s is refused, and nothing of the run is stored',
    async (key) => {
      const bad = { ...game('b'), [key]: 'secret' } as ExternalGame
      await expect(save([placed(game('a')), placed(bad)])).rejects.toThrow()
      expect(await urls()).toEqual([])
    },
  )

  test('the source URL is the identity: read again, it is the same row with fresh facts', async () => {
    await save([placed(game('a'))])
    const [before] = (await list()).items
    await save([placed(game('a', 24 * H, { freePlaces: 1 }))], at(30 * MIN))
    const after = (await list({}, at(30 * MIN))).items
    expect(after).toEqual([{ ...before, freePlaces: 1, readAt: vn(at(30 * MIN)) }])
  })

  test('a run takes away only what its own source said is gone', async () => {
    await save([placed(game('a')), placed(game('b'))])
    const other = { source: 'other', games: [], gone: [url('a')], readAt: NOW }
    expect(await saveExternalGames(t.db, other)).toEqual({ saved: 0, gone: 0 })
    expect(await save([], NOW, [url('a')])).toEqual({ saved: 0, gone: 1 })
    expect(await urls()).toEqual([url('b')])
    await expect(
      saveExternalGames(t.db, { ...other, games: [placed(game('c'))], gone: [] }),
    ).rejects.toThrow()
  })
})

describe('what never appears', () => {
  test('a game that has started; its row goes when it is over', async () => {
    await save([placed(game('a', H)), placed(game('b', 5 * H))])
    expect(await urls({}, at(H - 1))).toEqual([url('a'), url('b')])
    expect(await urls({}, at(H))).toEqual([url('b')])
    expect(await knownExternalGames(t.db, 'site', at(H))).toHaveLength(1)
    expect(await deleteEndedExternalGames(t.db, at(3 * H - 1))).toBe(0)
    expect(await deleteEndedExternalGames(t.db, at(3 * H))).toBe(1)
    expect(await t.raw.select().from(externalGames)).toHaveLength(1)
  })

  test('a game whose last good check is too old, though its row is still there', async () => {
    const limit = EXTERNAL_GAME_MAX_AGE_MINUTES * MIN
    await save([placed(game('a'))])
    expect(await urls({}, at(limit - 1))).toEqual([url('a')])
    expect(await urls({}, at(limit))).toEqual([])
    expect(await t.raw.select().from(externalGames)).toHaveLength(1)
    // The next good check brings it back.
    await save([placed(game('a'))], at(limit))
    expect(await urls({}, at(limit))).toEqual([url('a')])
  })
})

describe('pages and filters', () => {
  test('sport, province, from (included) and to (excluded)', async () => {
    await save([
      placed(game('a', 1 * H)),
      placed(game('b', 2 * H, { sport: 'tennis' })),
      placed(game('c', 3 * H), { provinceId: 'ha-noi' }),
      placed(game('d', 4 * H), { provinceId: null }),
    ])
    expect(await urls({ sport: 'tennis' })).toEqual([url('b')])
    expect(await urls({ province: 'ha-noi' })).toEqual([url('c')])
    expect(await urls({ from: vn(at(2 * H)), to: at(4 * H).toISOString() })).toEqual([
      url('b'),
      url('c'),
    ])
    expect(await urls({ from: vn(at(-5 * H)), limit: 1 })).toEqual([url('a')])
    await expect(list({ from: vn(at(2 * H)), to: vn(at(2 * H)) })).rejects.toMatchObject({
      problemCode: 'invalid_time_window',
    })
    await expect(list({ to: vn(at(-H)) })).rejects.toMatchObject({
      problemCode: 'invalid_time_window',
    })
    await expect(list({ limit: 51 })).rejects.toMatchObject({ code: 'validation_failed' })
  })

  test('pages hold every game once, also when they start together', async () => {
    const all = Array.from({ length: 7 }, (_, i) => game(`g${i}`, (1 + Math.floor(i / 4)) * H))
    await save(all.map((g) => placed(g)))
    const seen: string[] = []
    let cursor: string | undefined
    for (let n = 0; n < 4; n++) {
      const p = await list({ limit: 2, cursor })
      seen.push(...p.items.map((g) => g.sourceUrl))
      cursor = p.nextCursor ?? undefined
      if (!cursor) break
    }
    expect(seen).toHaveLength(7)
    expect(new Set(seen).size).toBe(7)
    const first = await list({ limit: 2 })
    for (const bad of [{ cursor: 'x' }, { cursor: first.nextCursor!, sport: 'tennis' as const }]) {
      await expect(list(bad)).rejects.toMatchObject({ problemCode: 'invalid_cursor' })
    }
  })
})

describe('our venue', () => {
  const ids = {
    river: '11111111-1111-4111-8111-111111111111',
    twinA: '22222222-2222-4222-8222-222222222222',
    twinB: '33333333-3333-4333-8333-333333333333',
    north: '44444444-4444-4444-8444-444444444444',
  }
  const venue = async (id: string, slug: string, name: string, province: string) => {
    await t.client.query(`insert into venues (id, slug, display_name) values ($1, $2, $3)`, [
      id,
      slug,
      name,
    ])
    await t.client.query(
      `insert into venue_search (venue_id, slug, name, name_search, location, status, confidence,
         completeness, sports, source_updated_at)
       values ($1, $2, $3, lower($3), ST_MakePoint(106.6, 10.8)::geography, 'unverified', 0.5, 0.5,
         '{badminton}', now())`,
      [id, slug, name],
    )
    const hash = 'a'.repeat(64)
    await t.client.query(
      `insert into venue_pages (venue_id, digest, placement_input, province_id, province_basis,
         ward_slug, ward_name, ward_basis, content_changed_at, indexable, independent_sources, updated_at)
       values ($1, $2, $2, $3, 'address', 'go-vap', 'Go Vap', 'address', now(), true, 1, now())
       on conflict (venue_id) do update set province_id = excluded.province_id,
         province_basis = excluded.province_basis, ward_slug = excluded.ward_slug,
         ward_name = excluded.ward_name, ward_basis = excluded.ward_basis`,
      [id, hash, province],
    )
  }
  const match = async (g: ExternalGame, provinceId: PlacedExternalGame['provinceId']) =>
    (await matchExternalGameVenues(t.db, [{ game: g, provinceId }])).get(g.sourceUrl) ?? null

  beforeAll(async () => {
    await venue(ids.river, 'riverside', 'Riverside', 'ho-chi-minh-city')
    await venue(ids.twinA, 'twin-a', 'Twin Court', 'ho-chi-minh-city')
    await venue(ids.twinB, 'twin-b', 'Twin Court', 'ho-chi-minh-city')
    await venue(ids.north, 'northside', 'Northside', 'ha-noi')
  })

  test('only a sure match in the same province', async () => {
    expect(await match(game('a'), 'ho-chi-minh-city')).toBe(ids.river)
    expect(await match(game('a'), null)).toBeNull()
    expect(await match(game('a'), 'ha-noi')).toBeNull()
    expect(await match(game('a', H, { venueName: 'Twin Court' }), 'ho-chi-minh-city')).toBeNull()
    expect(await match(game('a', H, { venueName: 'Northside' }), 'ho-chi-minh-city')).toBeNull()
    expect(await match(game('a', H, { venueName: null }), 'ho-chi-minh-city')).toBeNull()
  })

  test('the slug is the one the venue has today', async () => {
    const slug = async () => (await list()).items[0]!.venueSlug
    await save([placed(game('a'), { venueId: ids.river })])
    expect(await slug()).toBe('riverside')
    await t.client.query(`update venues set merged_into_id = $1 where id = $2`, [
      ids.twinA,
      ids.river,
    ])
    expect(await slug()).toBe('twin-a')
    await t.client.query(`update venues set merged_into_id = null where id = $1`, [ids.river])
    await t.client.query(`update venues set publishable = false where id = $1`, [ids.river])
    expect(await slug()).toBeNull()
    expect(await match(game('a'), 'ho-chi-minh-city')).toBeNull()
    await t.client.query(`update venues set publishable = true where id = $1`, [ids.river])
  })
})

describe('who may do what', () => {
  test('the worker writes, the API reads, nobody else has a right', async () => {
    const { rows } = await t.client.query<{ role: string; p: string; ok: boolean }>(
      `select r as role, p, has_table_privilege(r, 'external_games', p) as ok
       from unnest($1::text[]) r, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p`,
      [[...DB_ROLES]],
    )
    const of = (role: string) => rows.filter((r) => r.role === role && r.ok).map((r) => r.p)
    expect(of('scm_app')).toEqual(['SELECT'])
    expect(of('scm_crawler').sort()).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE'])
    for (const role of DB_ROLES) {
      if (role !== 'scm_app' && role !== 'scm_crawler') expect([role, of(role)]).toEqual([role, []])
    }
    const rls = await t.client.query(
      `select relrowsecurity, relforcerowsecurity from pg_class where relname = 'external_games'`,
    )
    expect(rls.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
  })

  test('neither a visitor nor the admin of a club can change a game', async () => {
    await save([placed(game('a'))])
    const admin = await seedUser(t, 'Admin')
    const ctx = ctxOf(await seedClub(t, 'Club', admin), admin, 'admin')
    for (const q of [
      sql`update external_games set free_places = 0`,
      sql`delete from external_games`,
      sql`insert into external_games (source, source_name, source_url, sport, starts_at, ends_at, read_at)
          values ('site', 'Site', 'https://site.test/x', 'tennis', now(), now() + interval '1 hour', now())`,
    ]) {
      await expect(withClub(t.db, ctx, (tx) => tx.execute(q))).rejects.toThrow()
      await expect(withDiscoveryReader(t.db, (tx) => tx.execute(q))).rejects.toThrow()
    }
    expect((await list()).items[0]!.freePlaces).toBe(4)
  })

  test('the worker role that writes them sees no club and no game of ours', async () => {
    for (const q of [
      sql`select id from clubs`,
      sql`select id from games`,
      sql`select id from users`,
    ])
      await expect(withCrawler(t.db, (tx) => tx.execute(q))).rejects.toThrow()
  })
})

describe('apart from our own games', () => {
  test('not in the feed, the open games or the map pins', async () => {
    await save([placed(game('a'))])
    expect(await urls()).toHaveLength(1)
    const q = { level: 'any', places: 'any', limit: 20 } as const
    expect((await searchOpenFeed(t.db, null, q, { now: NOW })).items).toEqual([])
    const box = { minLat: 10.7, minLng: 106.5, maxLat: 10.9, maxLng: 106.7 }
    const pins = await searchOpenGamePins(t.db, GamePinQuery.parse(box), { now: NOW })
    expect(pins).toMatchObject({ pins: [], unplaced: 0 })
    const open = await searchOpenGames(t.db, OpenGameQuery.parse(box), { now: NOW })
    expect(open.items).toEqual([])
  })

  test('no other code of core names the table', () => {
    const src = join(import.meta.dirname, '../src')
    const files = (readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts'))
      .filter((f) =>
        /external_games\b(?!')|externalGames\b|external-games-schema/.test(
          readFileSync(join(src, f), 'utf8'),
        ),
      )
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => !f.startsWith('external-games/'))
    // The table itself, the switch's entry, the root export and the name of the job.
    expect(files.sort()).toEqual([
      'config-store/modules.ts',
      'db/external-games-schema.ts',
      'index.ts',
      'ops/domain/jobs.ts',
    ])
  })
})
