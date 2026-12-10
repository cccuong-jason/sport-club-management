import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { afterEach, describe, expect, test } from 'vitest'
import type { Database } from '../src/db/client'
import { MIGRATIONS_FOLDER, migratePglite } from '../src/db/migrate'
import { pgliteExtensions } from '../src/db/pglite'
import {
  bootstrapStatements,
  checkDatabase,
  DB_ROLES,
  EXPECTED_MIGRATIONS,
  pgliteRunner,
  probeSessionState,
  runBootstrap,
  SERVICE_ROLES,
  SUPABASE_API_ROLES,
  type SqlRunner,
} from '../src/db/portability'
import * as schema from '../src/db/schema'

/*
 * ADR 0034 on PGlite: a superuser prepares a database the way Supabase does (extensions in
 * their own schema, Data API roles with default privileges, an owner login that has CREATEROLE
 * and BYPASSRLS but is not a superuser), then the rest runs as that owner through
 * SET SESSION AUTHORIZATION. The same checks run against a real server in CI.
 */

const opened: PGlite[] = []
afterEach(async () => {
  while (opened.length) await opened.pop()!.close()
})

async function server(opts: { withExtensions?: boolean } = {}) {
  const c = new PGlite(
    opts.withExtensions === false ? {} : { extensions: await pgliteExtensions() },
  )
  opened.push(c)
  const run: SqlRunner = pgliteRunner(c)
  const db = drizzle(c, { schema }) as unknown as Database
  return { c, run, db }
}

/** What a Supabase project looks like before our first migration. */
async function supabaseLike(c: PGlite, extensionSchema = 'extensions') {
  await c.exec(`
    create role scm_owner login createrole bypassrls;
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    grant create on database postgres to scm_owner;
    grant all on schema public to scm_owner;
    alter default privileges for role scm_owner in schema public
      grant all on tables to anon, authenticated, service_role;
    alter default privileges for role scm_owner in schema public
      grant all on sequences to anon, authenticated, service_role;
  `)
  if (extensionSchema !== 'public') {
    await c.exec(`
      create schema ${extensionSchema};
      grant usage on schema ${extensionSchema} to scm_owner with grant option;
    `)
  }
  await c.exec(`
    create extension postgis with schema ${extensionSchema};
    create extension pg_trgm with schema ${extensionSchema};
  `)
}

const asOwner = (c: PGlite) =>
  c.exec(`set session authorization scm_owner; set search_path to "$user", public`)

async function canSetRole(c: PGlite, role: string) {
  try {
    await c.exec(`begin; set local role ${role}; commit;`)
    return true
  } catch {
    await c.exec('rollback')
    return false
  }
}

describe('Supabase-shaped database, non-superuser owner', () => {
  test('migrations alone leave the owner unable to SET ROLE (Postgres 16+); the bootstrap fixes it', async () => {
    const { c, run, db } = await server()
    await supabaseLike(c)
    await asOwner(c)
    await c.exec(`set search_path to "$user", public, extensions`)
    await migrate(drizzle(c), { migrationsFolder: MIGRATIONS_FOLDER })
    const [v] = await run(`select current_setting('server_version_num')::int as v`)
    expect(Number(v!.v)).toBeGreaterThanOrEqual(160000)
    expect(await canSetRole(c, 'scm_app')).toBe(false)
    const before = await checkDatabase(run)
    expect(before.problems.filter((p) => p.code === 'role_not_granted')).toHaveLength(
      DB_ROLES.length,
    )

    await migratePglite(db)
    for (const role of DB_ROLES) expect(await canSetRole(c, role)).toBe(true)
    expect((await checkDatabase(run)).ok).toBe(true)
  })

  test('the production path: bootstrap, migrate, bootstrap as the owner', async () => {
    const { c, run, db } = await server()
    await supabaseLike(c)
    await asOwner(c)
    await migratePglite(db)

    const report = await checkDatabase(run, { services: ['web', 'api', 'worker'] })
    expect(report.problems).toEqual([])
    expect(report.login).toBe('scm_owner')
    expect(report.extensions.map((e) => [e.name, e.schema])).toEqual([
      ['pg_trgm', 'extensions'],
      ['postgis', 'extensions'],
    ])
    expect(report.migrations).toMatchObject({
      applied: EXPECTED_MIGRATIONS.count,
      expected: EXPECTED_MIGRATIONS.count,
    })

    // Every scm role can reach PostGIS and pg_trgm through the extensions schema.
    for (const role of DB_ROLES) {
      const [u] = await run(`select has_schema_privilege('${role}', 'extensions', 'USAGE') as ok`)
      expect(u!.ok, role).toBe(true)
    }
    await c.exec(`begin; set local role scm_app;`)
    const [geo] = await run(
      `select round(ST_Distance(ST_MakePoint(106.7, 10.77)::geography, ST_MakePoint(106.71, 10.77)::geography)) as m,
              similarity('san bong', 'san bong da') > 0.3 as trgm`,
    )
    await c.exec('commit')
    expect(Number(geo!.m)).toBeGreaterThan(1000)
    expect(geo!.trgm).toBe(true)

    // The Data API roles lost the default grants on every table we created.
    const leaked = await run(`
      select r.rolname, c.relname from pg_class c
      join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      cross join pg_roles r
      where c.relkind in ('r', 'p', 'S') and r.rolname in (${SUPABASE_API_ROLES.map((r) => `'${r}'`).join(', ')})
        and (has_table_privilege(r.oid, c.oid, 'SELECT') or has_table_privilege(r.oid, c.oid, 'INSERT'))
        and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')`)
    expect(leaked).toEqual([])
    const [tables] = await run(
      `select count(*)::int as n from pg_tables where schemaname = 'public'`,
    )
    expect(Number(tables!.n)).toBeGreaterThan(50)

    // The owner's search_path is a role setting: new sessions (pooled or not) resolve PostGIS.
    const [setting] = await run(
      `select array_to_string(setconfig, ';') as s from pg_db_role_setting s
       join pg_roles r on r.oid = s.setrole where r.rolname = 'scm_owner'`,
    )
    expect(String(setting!.s)).toBe('search_path="$user", public, extensions')
  })

  test('the bootstrap is idempotent and runs before any table exists', async () => {
    const { c, run } = await server()
    await supabaseLike(c)
    await asOwner(c)
    const opts = { logins: [{ login: 'scm_owner', roles: DB_ROLES }] }
    const n = await runBootstrap(run, opts)
    expect(n).toBe(bootstrapStatements(opts).length)
    await runBootstrap(run, opts)
    const roles = await run(
      `select rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole from pg_roles where rolname like 'scm\\_%' and rolname <> 'scm_owner' order by 1`,
    )
    expect(roles.map((r) => r.rolname)).toEqual([...DB_ROLES].sort())
    for (const r of roles) {
      expect(r).toMatchObject({
        rolcanlogin: false,
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
      })
    }
  })

  test('split logins get only their services roles', async () => {
    const { c, run } = await server()
    await supabaseLike(c)
    await c.exec(
      `create role api_login login; create role worker_login login; create role web_login login;`,
    )
    await c.exec(`grant api_login, worker_login, web_login to scm_owner with admin option`)
    await asOwner(c)
    await runBootstrap(run, {
      logins: [
        { login: 'api_login', roles: SERVICE_ROLES.api },
        { login: 'worker_login', roles: SERVICE_ROLES.worker },
        { login: 'web_login', roles: SERVICE_ROLES.web },
      ],
    })
    const has = async (login: string, role: string) =>
      (await run(`select pg_has_role('${login}', '${role}', 'SET') as ok`))[0]!.ok
    expect(await has('web_login', 'scm_app')).toBe(true)
    // The ops portal (ADR 0044) gives the web its review and reader roles, never the crawler's.
    expect(await has('web_login', 'scm_ops_portal')).toBe(true)
    expect(await has('web_login', 'scm_venue_writer')).toBe(true)
    expect(await has('web_login', 'scm_crawler')).toBe(false)
    expect(await has('api_login', 'scm_ops_reader')).toBe(true)
    expect(await has('api_login', 'scm_crawler')).toBe(false)
    expect(await has('worker_login', 'scm_crawler')).toBe(true)
    expect(await has('worker_login', 'scm_sms_reporter')).toBe(false)

    // Each login got the search_path as a role setting; a new session would start with it.
    const settings = await run(
      `select r.rolname, array_to_string(s.setconfig, ';') as s from pg_db_role_setting s
       join pg_roles r on r.oid = s.setrole where r.rolname like '%\\_login' order by 1`,
    )
    expect(settings.map((r) => [r.rolname, r.s])).toEqual(
      ['api_login', 'web_login', 'worker_login'].map((l) => [
        l,
        'search_path="$user", public, extensions',
      ]),
    )
    await c.exec(`reset session authorization; set session authorization web_login`)
    await c.exec(`set search_path to "$user", public, extensions`)
    const report = await checkDatabase(run, { services: ['web'], refuseAhead: true })
    expect(report.problems.map((p) => p.code)).toEqual(['migrations_missing'])
    const wrong = await checkDatabase(run, { services: ['worker'] })
    expect(
      wrong.problems.filter((p) => p.code === 'role_not_granted').map((p) => p.detail),
    ).toEqual(SERVICE_ROLES.worker.filter((r) => !SERVICE_ROLES.web.includes(r)))
  })

  test('an existing layout is kept: PostGIS in public, or in a schema of its own', async () => {
    for (const where of ['public', 'gis']) {
      const { c, run, db } = await server()
      await supabaseLike(c, where)
      await asOwner(c)
      await migratePglite(db, { extensionsSchema: 'extensions' })
      const report = await checkDatabase(run)
      expect(report.problems, where).toEqual([])
      expect(report.extensions.every((e) => e.schema === where)).toBe(true)
      const [p] = await run(`show search_path`)
      expect(String(p!.search_path)).toContain('public')
      if (where !== 'public') expect(String(p!.search_path)).toContain(where)
    }
  }, 120_000) // migrates two fresh servers
})

describe('checkDatabase problems', () => {
  test('an empty server without extensions reports each missing piece', async () => {
    const { run } = await server({ withExtensions: false })
    const r = await checkDatabase(run)
    expect(r.ok).toBe(false)
    expect(r.problems.map((p) => p.code)).toEqual([
      'extension_missing',
      'extension_missing',
      ...DB_ROLES.map(() => 'role_missing'),
      'migrations_missing',
    ])
    expect(r.problems[0]!.detail).toBe('postgis')
  })

  test('an extension outside search_path is reported, not missing', async () => {
    const { c, run, db } = await server()
    await migratePglite(db)
    await c.exec(`set search_path to "$user", public`)
    const r = await checkDatabase(run)
    expect(r.problems.map((p) => [p.code, p.detail])).toEqual([
      ['extension_not_on_search_path', 'postgis'],
      ['extension_not_on_search_path', 'pg_trgm'],
    ])
  })

  test('migrations behind and ahead of this build', async () => {
    const { run, db } = await server()
    await migratePglite(db)
    const behind = await checkDatabase(run, {
      expected: { count: EXPECTED_MIGRATIONS.count + 1, latest: EXPECTED_MIGRATIONS.latest + 1 },
    })
    expect(behind.problems.map((p) => p.code)).toEqual(['migrations_behind'])
    const ahead = await checkDatabase(run, {
      expected: { count: EXPECTED_MIGRATIONS.count - 1, latest: EXPECTED_MIGRATIONS.latest - 1 },
    })
    expect(ahead.problems.map((p) => p.code)).toEqual(['migrations_ahead'])
    const tolerated = await checkDatabase(run, {
      expected: { count: EXPECTED_MIGRATIONS.count - 1, latest: EXPECTED_MIGRATIONS.latest - 1 },
      refuseAhead: false,
    })
    expect(tolerated.ok).toBe(true)
  })

  test('the session probe passes on a session and fails when state is lost', async () => {
    const { run } = await server({ withExtensions: false })
    expect(await probeSessionState(run)).toBeNull()
    // A transaction pooler hands statements to other server sessions: simulate by forgetting.
    let calls = 0
    const pooled: SqlRunner = async (text) => {
      calls++
      if (text.includes('current_setting')) return [{ v: null }]
      return run(text)
    }
    expect(await probeSessionState(pooled)).toEqual({
      code: 'session_state_not_kept',
      detail: 'a session setting was lost between statements',
    })
    expect(calls).toBe(2)
  })
})
