import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { Database } from '../src/db/client'
import { migratePglite } from '../src/db/migrate'
import { pgliteExtensions } from '../src/db/pglite'
import {
  DATA_FILE,
  DumpError,
  exportDatabase,
  importDatabase,
  MANIFEST_FILE,
  pgDumpDataArgs,
  pgDumpQueueArgs,
  pgliteRunner,
  pgRestoreDataArgs,
  pgRestoreQueueArgs,
  readDump,
  toolConnection,
  verifyAgainstManifest,
  type DumpManifest,
  type ToolRunner,
} from '../src/db/portability'
import * as schema from '../src/db/schema'
import { seedClub, seedMember, seedUser, seedVenue, type TestDb } from './helpers/db'

/*
 * Export/import orchestration (ADR 0034) between two PGlite servers with different PostGIS
 * layouts (source: `extensions`, Supabase; target: `public`). pg_dump/pg_restore cannot run
 * against PGlite, so a fake tool copies rows as JSON; it honours the same arguments (table
 * list, file). CI runs the real binaries between two PostGIS servers.
 */

const URL_SRC = 'postgres://owner:s3cret-pass@source.example:5432/postgres'
const URL_DST = 'postgres://owner:s3cret-pass@target.example:5432/postgres'

async function openServer(extensionsSchema: string) {
  const client = new PGlite({ extensions: await pgliteExtensions() })
  await client.exec(`set search_path to "$user", public, extensions`)
  const raw = drizzle(client, { schema })
  const db = raw as unknown as Database
  return {
    client,
    raw,
    db,
    run: pgliteRunner(client),
    migrate: () => migratePglite(db, { extensionsSchema }),
  }
}

type Server = Awaited<ReturnType<typeof openServer>>

/** A pg_dump/pg_restore stand-in over two PGlite servers, recording its calls. */
function fakeTools(src: Server, dst: Server) {
  const calls: { tool: string; args: string[]; env: Record<string, string> }[] = []
  let failRestore = false
  const tool: ToolRunner = async (name, args, env) => {
    calls.push({ tool: name, args, env })
    const file = args.find((a) => a.startsWith('--file='))?.slice(7) ?? args.at(-1)!
    if (name === 'pg_dump') {
      const tables = args.filter((a) => a.startsWith('--table=public.')).map((a) => a.slice(15))
      const out: Record<string, unknown[]> = {}
      for (const t of tables) {
        const kind = await src.run(
          `select relkind from pg_class where oid = 'public.${t}'::regclass`,
        )
        if (kind[0]!.relkind !== 'r') continue
        const [r] = await src.run(
          `select coalesce(json_agg(to_jsonb(x)), '[]') as rows from public.${t} x`,
        )
        out[t] = r!.rows as unknown[]
      }
      await writeFile(file, JSON.stringify(out))
      return
    }
    if (failRestore) throw new DumpError('tool_failed', 'pg_restore exited with 1')
    if (args.includes('--data-only')) {
      const data = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown[]>
      // pg_restore orders by foreign keys; the fake defers them instead (superuser here).
      await dst.client.exec(`set session_replication_role = replica`)
      try {
        for (const [t, rows] of Object.entries(data)) {
          if (!rows.length) continue
          await dst.client.query(
            `insert into public.${t} select * from jsonb_populate_recordset(null::public.${t}, $1)`,
            [JSON.stringify(rows)],
          )
        }
      } finally {
        await dst.client.exec(`set session_replication_role = origin`)
      }
    }
  }
  return { tool, calls, failNextRestore: () => (failRestore = true) }
}

let src: Server
let dir: string
let manifest: DumpManifest

async function seed(s: Server) {
  const t = { raw: s.raw, db: s.db } as unknown as TestDb
  const admin = await seedUser(t, 'Admin One')
  const member = await seedUser(t, 'Member Two')
  const club = await seedClub(t, 'Dump FC', admin)
  await seedMember(t, club, member)
  const venueId = '01900000-0000-7000-8000-000000000001'
  await seedVenue(t, venueId, 'Dump Pitch')
  await s.client.exec(`
    update venues set location = ST_SetSRID(ST_MakePoint(106.70098, 10.77689), 4326)::geography
    where id = '${venueId}';
    insert into domain_events (id, code, params, subject_type, subject_id, dedupe_key, occurred_at)
    values ('01900000-0000-7000-8000-0000000000e1', 'match.accepted', '{}', 'match',
            '01900000-0000-7000-8000-0000000000aa', 'dump-test-1', now());
  `)
}

beforeAll(async () => {
  src = await openServer('extensions')
  await src.migrate()
  await seed(src)
  dir = await mkdtemp(join(tmpdir(), 'scm-dump-'))
  const dst = await openServer('public')
  const fake = fakeTools(src, dst)
  manifest = await exportDatabase({
    url: URL_SRC,
    run: src.run,
    outDir: dir,
    tool: fake.tool,
    includeQueue: true,
    now: () => new Date('2026-12-05T01:00:00Z'),
  })
  await dst.client.close()
})

afterAll(async () => {
  await src.client.close()
  await rm(dir, { recursive: true, force: true })
})

describe('export', () => {
  test('manifest: counts from the snapshot, journal, extensions, our tables only', async () => {
    expect(manifest.format).toBe('scm-dump-v1')
    expect(manifest.createdAt).toBe('2026-12-05T01:00:00.000Z')
    const rows = Object.fromEntries(manifest.tables.map((t) => [t.name, t.rows]))
    expect(rows).toMatchObject({ users: 2, clubs: 1, club_members: 2, venues: 1, domain_events: 1 })
    expect(rows.outbox_pending).toBe(1)
    expect(manifest.tables.map((t) => t.name)).not.toContain('spatial_ref_sys')
    expect(manifest.extensions.map((e) => [e.name, e.schema])).toEqual([
      ['pg_trgm', 'extensions'],
      ['postgis', 'extensions'],
    ])
    expect(manifest.migrations.hashes).toHaveLength(manifest.migrations.count)
    // No pg-boss schema on this server: no queue file even when asked for.
    expect(manifest.files.queue).toBeNull()
    expect(JSON.parse(await readFile(join(dir, MANIFEST_FILE), 'utf8'))).toEqual(manifest)
  })

  test('the read-only snapshot transaction is closed afterwards', async () => {
    const [r] = await src.run(`select current_setting('transaction_read_only') as ro`)
    expect(r!.ro).toBe('off')
  })
})

describe('import', () => {
  test('into a fresh server with PostGIS in public: data, RLS, triggers, verification', async () => {
    const dst = await openServer('public')
    const fake = fakeTools(src, dst)
    const events: Record<string, unknown>[] = []
    const report = await importDatabase({
      url: URL_DST,
      run: dst.run,
      inDir: dir,
      tool: fake.tool,
      migrate: dst.migrate,
      log: (e) => events.push(e),
    })
    expect(report).toMatchObject({ ok: true, mismatches: [] })
    expect(report.postgis.source).toBe(report.postgis.target)
    expect(events.map((e) => e.event)).toEqual([
      'import_migrated',
      'import_data_loaded',
      'import_verified',
    ])

    // Geography survived the move between layouts.
    const [geo] = await dst.run(
      `select round(ST_Y(location::geometry)::numeric, 5)::text as lat, round(ST_X(location::geometry)::numeric, 5)::text as lng from venues`,
    )
    expect(geo).toEqual({ lat: '10.77689', lng: '106.70098' })
    const [ext] = await dst.run(
      `select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where extname = 'postgis'`,
    )
    expect(ext!.nspname).toBe('public')

    // The outbox trigger did not fire for history: one pending row, as in the source.
    const [pending] = await dst.run(`select count(*)::int as n from outbox_pending`)
    expect(pending!.n).toBe(1)
    // Everything switched off for the load is back on.
    const off = await dst.run(
      `select c.relname from pg_trigger g join pg_class c on c.oid = g.tgrelid
       where not g.tgisinternal and g.tgenabled <> 'O'`,
    )
    expect(off).toEqual([])
    const [forced] = await src.run(
      `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relforcerowsecurity`,
    )
    const [forcedDst] = await dst.run(
      `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relforcerowsecurity`,
    )
    expect(forcedDst!.n).toBe(forced!.n)
    expect(Number(forced!.n)).toBeGreaterThan(20)

    // Passwords travel in PGPASSWORD, never in arguments.
    for (const c of fake.calls) {
      expect(c.args.join(' ')).not.toContain('s3cret-pass')
      expect(c.env).toEqual({ PGPASSWORD: 's3cret-pass' })
    }

    // A second import into the same target is refused.
    await expect(
      importDatabase({
        url: URL_DST,
        run: dst.run,
        inDir: dir,
        tool: fake.tool,
        migrate: dst.migrate,
      }),
    ).rejects.toMatchObject({ code: 'target_not_empty' })

    // Verification catches drift.
    await dst.client.exec(`delete from club_members where role = 'member'`)
    const drift = await verifyAgainstManifest(dst.run, manifest)
    expect(drift.ok).toBe(false)
    expect(drift.mismatches).toEqual([
      { kind: 'rows', table: 'club_members', expected: 2, actual: 1 },
    ])
    await dst.client.close()
  })

  test('a failed restore still switches RLS and triggers back on', async () => {
    const dst = await openServer('extensions')
    const fake = fakeTools(src, dst)
    fake.failNextRestore()
    await expect(
      importDatabase({
        url: URL_DST,
        run: dst.run,
        inDir: dir,
        tool: fake.tool,
        migrate: dst.migrate,
      }),
    ).rejects.toMatchObject({ code: 'tool_failed' })
    const [notForced] = await dst.run(
      `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relrowsecurity and not c.relforcerowsecurity`,
    )
    expect(notForced!.n).toBe(0)
    const off = await dst.run(
      `select 1 from pg_trigger g where not g.tgisinternal and g.tgenabled <> 'O'`,
    )
    expect(off).toEqual([])
    await dst.client.close()
  })

  test('refuses a dump of another migration version, a corrupt file and an unknown format', async () => {
    const dst = await openServer('extensions')
    const fake = fakeTools(src, dst)
    const attempt = () =>
      importDatabase({
        url: URL_DST,
        run: dst.run,
        inDir: dir,
        tool: fake.tool,
        migrate: dst.migrate,
      })
    const original = await readFile(join(dir, MANIFEST_FILE), 'utf8')
    try {
      const older = {
        ...manifest,
        migrations: { ...manifest.migrations, count: manifest.migrations.count - 1 },
      }
      await writeFile(join(dir, MANIFEST_FILE), JSON.stringify(older))
      await expect(attempt()).rejects.toMatchObject({ code: 'migration_version_mismatch' })

      await writeFile(join(dir, MANIFEST_FILE), JSON.stringify({ ...manifest, format: 'other' }))
      await expect(attempt()).rejects.toMatchObject({ code: 'dump_format_unknown' })

      await writeFile(join(dir, MANIFEST_FILE), 'not json')
      await expect(attempt()).rejects.toMatchObject({ code: 'dump_corrupt' })

      await writeFile(join(dir, MANIFEST_FILE), original)
      const data = await readFile(join(dir, DATA_FILE))
      await writeFile(join(dir, DATA_FILE), Buffer.concat([data, Buffer.from(' ')]))
      await expect(readDump(dir)).rejects.toMatchObject({ code: 'dump_corrupt' })
      await writeFile(join(dir, DATA_FILE), data)

      const noFile = {
        ...manifest,
        files: { ...manifest.files, data: { ...manifest.files.data, name: 'gone.dump' } },
      }
      await writeFile(join(dir, MANIFEST_FILE), JSON.stringify(noFile))
      await expect(readDump(dir)).rejects.toMatchObject({
        code: 'dump_corrupt',
        detail: 'gone.dump is missing',
      })
    } finally {
      await writeFile(join(dir, MANIFEST_FILE), original)
    }
    expect(fake.calls).toEqual([])
    // Nothing was migrated on the refused target.
    const [j] = await dst.run(`select to_regclass('drizzle.__drizzle_migrations') is null as fresh`)
    expect(j!.fresh).toBe(true)
    await dst.client.close()
  })
})

describe('tool arguments', () => {
  test('connection without the password', () => {
    expect(toolConnection('postgres://u:p%40ss@h:5432/db?sslmode=require')).toEqual({
      uri: 'postgres://u@h:5432/db?sslmode=require',
      env: { PGPASSWORD: 'p@ss' },
    })
    expect(toolConnection('postgres://u@h/db')).toEqual({ uri: 'postgres://u@h/db', env: {} })
  })

  test('pg_dump and pg_restore flags', () => {
    expect(pgDumpDataArgs({ uri: 'U', snapshot: 'S', file: 'F', tables: ['a', 'b'] })).toEqual([
      '--dbname=U',
      '--snapshot=S',
      '--format=custom',
      '--data-only',
      '--no-owner',
      '--no-privileges',
      '--compress=6',
      '--file=F',
      '--table=public.a',
      '--table=public.b',
    ])
    expect(pgDumpQueueArgs({ uri: 'U', snapshot: 'S', file: 'F' })).toContain('--schema=pgboss')
    expect(pgDumpQueueArgs({ uri: 'U', snapshot: 'S', file: 'F' })).not.toContain('--data-only')
    expect(pgRestoreDataArgs({ uri: 'U', file: 'F' })).toEqual([
      '--dbname=U',
      '--data-only',
      '--no-owner',
      '--no-privileges',
      '--single-transaction',
      '--exit-on-error',
      'F',
    ])
    expect(pgRestoreQueueArgs({ uri: 'U', file: 'F' })).not.toContain('--data-only')
  })
})
