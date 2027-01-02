/**
 * Migration 0086 (ADR 0098): outcomes recorded before it learn which observation they rest on, so
 * that a pin found wrong later can stop counting.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { expect, test } from 'vitest'
import type { Database } from '../src/db/client'
import { MIGRATIONS_FOLDER, migratePglite } from '../src/db/migrate'
import { pgliteExtensions } from '../src/db/pglite'

const V1 = '00000000-0000-4000-8000-000000000001'
const V2 = '00000000-0000-4000-8000-000000000002'
const ob = (n: number) => `00000000-0000-4000-9000-00000000000${n}`
const KEY = 'd'.repeat(64)

test('a geocoded outcome gets its own geocoder observation, also for an owner under RLS', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'scm-migrations-'))
  const client = new PGlite({ extensions: await pgliteExtensions() })
  try {
    await client.exec('set search_path to "$user", public, extensions')
    const db = drizzle(client) as unknown as Database
    cpSync(MIGRATIONS_FOLDER, folder, { recursive: true })
    const journal = join(folder, 'meta/_journal.json')
    const all = JSON.parse(readFileSync(journal, 'utf8')) as { entries: { tag: string }[] }
    const at = all.entries.findIndex((e) => e.tag.endsWith('_geocode_judging'))
    writeFileSync(journal, JSON.stringify({ ...all, entries: all.entries.slice(0, at) }))
    const opts = { extensionsSchema: 'extensions' }
    await migratePglite(db, { ...opts, migrationsFolder: folder })

    const observation = (n: number, venue: string, source: string, hash: string, day: number) => `
      insert into observations (id, venue_id, field, value, value_hash, source, source_family, source_ref,
        observed_at, fetched_at, evidence_hash, created_at)
      values ('${ob(n)}', '${venue}', 'location', '{"lat":10,"lng":106}', 'h${n}', '${source}', '${source}',
        'r${n}', now(), now(), '${hash}', '2026-12-0${day}')`
    await client.exec(`
      insert into venues (id, slug, display_name, name_key)
      values ('${V1}', 'one', 'One', 'one'), ('${V2}', 'two', 'Two', 'two');
      insert into geocode_cache (cache_key, provider, query, status, hits, fetched_at)
      values ('${KEY}', 'nominatim', 'q', 'found', '[]', now());
      ${observation(1, V1, 'geocoder', KEY, 1)};
      ${observation(2, V1, 'geocoder', KEY, 2)};
      ${observation(3, V1, 'geocoder', 'e'.repeat(64), 3)};
      ${observation(4, V1, 'osm', KEY, 4)};
      ${observation(5, V2, 'geocoder', KEY, 5)};
      insert into venue_geocodes (venue_id, address, status, level, confidence, provider, cache_key)
      values ('${V1}', 'a', 'geocoded', 'house', 0.3, 'nominatim', '${KEY}');
      insert into venue_geocodes (venue_id, address, status) values ('${V2}', 'b', 'no_match');
      create role plain_owner nologin;
      grant create on schema public to plain_owner;
      alter table observations owner to plain_owner;
      alter table venue_geocodes owner to plain_owner;`)

    await migratePglite(db, opts)
    const read = async () =>
      (
        await client.query<{ observation_id: string | null; judge_version: number }>(
          'select observation_id, judge_version from venue_geocodes order by venue_id',
        )
      ).rows
    const filled = [
      { observation_id: ob(2), judge_version: 1 },
      { observation_id: null, judge_version: 1 },
    ]
    expect(await read()).toEqual(filled)

    // The statements once more as a login that owns the tables but is no superuser.
    await client.exec('update venue_geocodes set observation_id = null')
    const text = readFileSync(join(MIGRATIONS_FOLDER, '0086_geocode_judging_rls.sql'), 'utf8')
    await client.exec('set role plain_owner')
    for (const s of text.split('--> statement-breakpoint').filter((x) => !x.includes('GRANT')))
      await client.exec(s)
    await client.exec('reset role')
    expect(await read()).toEqual(filled)
    const forced = await client.query(
      "select relname from pg_class where relname in ('observations', 'venue_geocodes') and relforcerowsecurity",
    )
    expect(forced.rows).toHaveLength(2)
  } finally {
    await client.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, 120_000)
