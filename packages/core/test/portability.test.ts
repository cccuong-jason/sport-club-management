import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  assertSessionConnection,
  bootstrapStatements,
  BootstrapError,
  classifyDatabaseUrl,
  currentLogin,
  DatabaseConfigError,
  DB_EXTENSIONS,
  DB_ROLES,
  describeConnection,
  driverOptions,
  isPlainIdentifier,
  parseBootstrapArgs,
  parseCheckArgs,
  POOL_MODE_OVERRIDES,
  resultRows,
  rolesFor,
  runBootstrap,
  searchPathExpression,
  searchPathFor,
  SERVICE_ROLES,
  SERVICES,
  type SessionPurpose,
} from '../src/db/portability'
import { MIGRATIONS_FOLDER } from '../src/db/migrate'

type SourceLine = { f: string; i: number; line: string }

/** Every line of the files that is not a comment. Read once and shared by all the rules of a scan. */
function codeLines(root: string, files: string[], isComment: (line: string) => boolean) {
  return files.flatMap((path) => {
    const f = relative(root, path)
    return readFileSync(path, 'utf8')
      .split('\n')
      .map((line, i): SourceLine => ({ f, i: i + 1, line }))
      .filter(({ line }) => !isComment(line))
  })
}

const REF = 'abcdefghijklmnopqrst'

describe('classifyDatabaseUrl', () => {
  const cases: [string, string, string, string][] = [
    // url, provider, mode, reason
    [
      `postgres://postgres.${REF}:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres`,
      'supabase',
      'transaction',
      'supabase_pooler',
    ],
    [
      `postgres://postgres.${REF}:pw@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
      'supabase',
      'session',
      'supabase_pooler',
    ],
    [
      `postgres://postgres.${REF}:pw@aws-1-ap-southeast-1.POOLER.supabase.com/postgres`,
      'supabase',
      'session',
      'supabase_pooler',
    ],
    [
      `postgresql://postgres:pw@db.${REF}.supabase.co:5432/postgres`,
      'supabase',
      'direct',
      'supabase_direct',
    ],
    [
      `postgresql://postgres:pw@db.${REF}.supabase.co/postgres`,
      'supabase',
      'direct',
      'supabase_direct',
    ],
    // Supabase's dedicated PgBouncer listens on the direct host, port 6543.
    [
      `postgresql://postgres:pw@db.${REF}.supabase.co:6543/postgres`,
      'supabase',
      'transaction',
      'port',
    ],
    ['postgres://scm:pw@10.0.0.5:5432/scm', 'generic', 'direct', 'port'],
    ['postgres://scm:pw@localhost/scm', 'generic', 'direct', 'port'],
    ['postgres://scm:pw@pgbouncer.internal:6543/scm', 'generic', 'transaction', 'port'],
    [
      'postgres://scm:pw@proxy.internal:5433/scm?pgbouncer=true',
      'generic',
      'transaction',
      'pgbouncer_param',
    ],
    ['postgres://scm:pw@proxy.internal:5433/scm?pgbouncer=false', 'generic', 'direct', 'port'],
    // A look-alike host is not Supabase.
    ['postgres://u:pw@pooler.supabase.com.evil.test:6543/db', 'generic', 'transaction', 'port'],
    ['postgres://u:pw@db.x.supabase.co.evil.test:5432/db', 'generic', 'direct', 'port'],
  ]
  test.each(cases)('%s', (url, provider, mode, reason) => {
    expect(classifyDatabaseUrl(url)).toMatchObject({ provider, mode, reason })
  })

  test('pglite is embedded', () => {
    expect(classifyDatabaseUrl('pglite://memory')).toEqual({
      provider: 'pglite',
      mode: 'embedded',
      host: null,
      port: null,
      reason: 'pglite',
    })
    // An override does not apply to the embedded database.
    expect(classifyDatabaseUrl('pglite:///tmp/x', 'transaction').mode).toBe('embedded')
  })

  test('DATABASE_POOL_MODE overrides the URL; empty means none', () => {
    const url = `postgres://postgres.${REF}:pw@aws-0-x.pooler.supabase.com:6543/postgres`
    for (const m of POOL_MODE_OVERRIDES) {
      expect(classifyDatabaseUrl(url, m)).toMatchObject({ mode: m, reason: 'override' })
    }
    expect(classifyDatabaseUrl(url, '').mode).toBe('transaction')
    expect(classifyDatabaseUrl(url, null).mode).toBe('transaction')
  })

  test('invalid URLs and overrides fail with a code and without the URL', () => {
    const secret = 'S3cretPassw0rd'
    const bad = [`mysql://u:${secret}@h/db`, `not a url ${secret}`, `http://u:${secret}@h/db`]
    for (const url of bad) {
      try {
        classifyDatabaseUrl(url)
        expect.unreachable()
      } catch (e) {
        expect(e).toBeInstanceOf(DatabaseConfigError)
        expect((e as DatabaseConfigError).code).toBe('database_url_invalid')
        expect(String((e as Error).message)).not.toContain(secret)
      }
    }
    expect(() => classifyDatabaseUrl('postgres://u@h/db', 'pooled')).toThrow(
      expect.objectContaining({ code: 'pool_mode_invalid' }),
    )
  })

  test('property: the description never carries the password or user', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9]{8,24}$/),
        fc.constantFrom(5432, 6543, 5433),
        (pw, port) => {
          const info = classifyDatabaseUrl(`postgres://someone:${pw}@h.example:${port}/db`)
          const text = JSON.stringify(describeConnection(info))
          return !text.includes(pw) && !text.includes('someone')
        },
      ),
    )
  })

  test('property: port 6543 is a transaction pooler unless overridden', () => {
    fc.assert(
      fc.property(fc.domain(), (host) => {
        const info = classifyDatabaseUrl(`postgres://u:p@${host}:6543/db`)
        return info.mode === 'transaction'
      }),
    )
  })
})

describe('session requirement and driver options', () => {
  const purposes: SessionPurpose[] = ['worker', 'migrate', 'export', 'import', 'bootstrap']
  test.each(purposes)('%s refuses a transaction pooler and accepts the rest', (purpose) => {
    const tx = classifyDatabaseUrl('postgres://u:p@h:6543/db')
    expect(() => assertSessionConnection(tx, purpose)).toThrow(
      expect.objectContaining({ code: 'session_connection_required' }),
    )
    for (const url of ['postgres://u:p@h:5432/db', 'pglite://memory']) {
      expect(() => assertSessionConnection(classifyDatabaseUrl(url), purpose)).not.toThrow()
    }
    expect(() =>
      assertSessionConnection(classifyDatabaseUrl('postgres://u:p@h:5432/db', 'session'), purpose),
    ).not.toThrow()
  })

  test('prepared statements are off only behind a transaction pooler', () => {
    expect(driverOptions(classifyDatabaseUrl('postgres://u:p@h:6543/db'))).toEqual({
      prepare: false,
    })
    expect(driverOptions(classifyDatabaseUrl('postgres://u:p@h:5432/db'))).toEqual({
      prepare: true,
    })
    expect(driverOptions(classifyDatabaseUrl('pglite://memory'))).toEqual({ prepare: true })
  })
})

describe('roles', () => {
  test('DB_ROLES is exactly the set of roles the migrations create', () => {
    const created = new Set<string>()
    for (const f of readdirSync(MIGRATIONS_FOLDER).filter((f) => f.endsWith('.sql'))) {
      const text = readFileSync(join(MIGRATIONS_FOLDER, f), 'utf8')
      for (const m of text.matchAll(/CREATE ROLE\s+([a-z_]+)/gi)) created.add(m[1]!)
    }
    expect([...created].sort()).toEqual([...DB_ROLES].sort())
  })

  test('every service role is a known role, and every role serves some service', () => {
    for (const s of SERVICES) for (const r of SERVICE_ROLES[s]) expect(DB_ROLES).toContain(r)
    expect(rolesFor(SERVICES)).toEqual([...DB_ROLES])
    // The ops portal (ADR 0044) runs in the web app: it reads and decides as the API does.
    expect(rolesFor(['web'])).toEqual([
      'scm_app',
      'scm_venue_writer',
      'scm_ops_reader',
      'scm_social_operator',
      'scm_ops_portal',
      // Host reliability on match and game reads (ADR 0057).
      'scm_host_stats',
      // Attendance counts on match reads (ADR 0056).
      'scm_match_counts',
    ])
    expect(rolesFor([])).toEqual([])
  })

  test('identifiers and search paths', () => {
    for (const ok of ['postgres', 'scm_api', '_x', 'a1']) expect(isPlainIdentifier(ok)).toBe(true)
    for (const bad of [
      'Postgres',
      'postgres.ref',
      'a b',
      '1a',
      '',
      'x;drop',
      `a${'b'.repeat(63)}`,
    ]) {
      expect(isPlainIdentifier(bad)).toBe(false)
    }
    expect(searchPathFor('extensions')).toBe('"$user", public, extensions')
    expect(searchPathFor('public')).toBe('"$user", public')
  })
})

describe('bootstrapStatements', () => {
  const all = { logins: [{ login: 'postgres', roles: DB_ROLES }] }

  test('order: schema, extensions, roles, memberships, usage, search_path, Data API revokes', () => {
    const s = bootstrapStatements(all)
    expect(s[0]).toBe('CREATE SCHEMA IF NOT EXISTS extensions')
    expect(s.slice(1, 1 + DB_EXTENSIONS.length).join('\n')).toMatch(
      /CREATE EXTENSION postgis WITH SCHEMA extensions[\s\S]*CREATE EXTENSION pg_trgm WITH SCHEMA extensions/,
    )
    const roles = s.filter((x) => x.includes('CREATE ROLE'))
    expect(roles).toHaveLength(DB_ROLES.length)
    expect(roles.every((r) => / NOLOGIN;/.test(r))).toBe(true)
    const grants = s.filter((x) => /GRANT scm_\w+ TO postgres/.test(x))
    expect(grants).toHaveLength(DB_ROLES.length)
    expect(grants[0]).toContain(`pg_has_role('postgres', 'scm_app', 'SET')`)
    expect(grants[0]).toContain(`pg_has_role('postgres', 'scm_app', 'MEMBER')`)
    expect(s.at(-2)).toContain(`ALTER ROLE %I SET search_path TO %s', 'postgres'`)
    expect(s.at(-1)).toContain('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I')
    expect(s.at(-1)).toContain('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES')
  })

  test('public layout and no extension management', () => {
    const pub = bootstrapStatements({ ...all, extensionsSchema: 'public' })
    expect(pub.some((x) => x.startsWith('CREATE SCHEMA'))).toBe(false)
    expect(pub.some((x) => x.includes('WITH SCHEMA public'))).toBe(true)
    const none = bootstrapStatements({ ...all, createExtensions: false })
    expect(none.some((x) => x.includes('CREATE EXTENSION') || x.startsWith('CREATE SCHEMA'))).toBe(
      false,
    )
  })

  test('several logins get their own grants and search paths', () => {
    const s = bootstrapStatements({
      logins: [
        { login: 'api_login', roles: SERVICE_ROLES.api },
        { login: 'web_login', roles: SERVICE_ROLES.web },
      ],
    })
    expect(s.filter((x) => x.includes('TO api_login'))).toHaveLength(SERVICE_ROLES.api.length)
    expect(s.filter((x) => x.includes('TO web_login'))).toHaveLength(SERVICE_ROLES.web.length)
    expect(s.filter((x) => x.includes('ALTER ROLE %I'))).toHaveLength(2)
  })

  test('refuses identifiers that would need quoting, and unknown roles', () => {
    for (const login of ['Postgres', 'postgres.ref', `x'; drop table users; --`]) {
      expect(() => bootstrapStatements({ logins: [{ login, roles: ['scm_app'] }] })).toThrow(
        BootstrapError,
      )
    }
    expect(() => bootstrapStatements({ ...all, extensionsSchema: 'Extensions"; drop' })).toThrow(
      expect.objectContaining({ code: 'invalid_identifier' }),
    )
    expect(() =>
      bootstrapStatements({ logins: [{ login: 'p', roles: ['superuser' as never] }] }),
    ).toThrow(expect.objectContaining({ code: 'unknown_role', detail: 'superuser' }))
    expect(() => searchPathExpression('a-b')).toThrow(BootstrapError)
  })

  test('runBootstrap runs every statement and names the failing step', async () => {
    const seen: string[] = []
    const n = await runBootstrap(async (t) => (seen.push(t), []), all)
    expect(seen).toEqual(bootstrapStatements(all))
    expect(n).toBe(seen.length)
    let i = 0
    await expect(
      runBootstrap(async () => {
        if (++i === 3) throw new Error('permission denied to create extension "postgis"')
        return []
      }, all),
    ).rejects.toMatchObject({
      code: 'bootstrap_failed',
      detail: 'step 3: permission denied to create extension "postgis"',
    })
    await expect(
      runBootstrap(async () => {
        throw 'plain'
      }, all),
    ).rejects.toMatchObject({ detail: 'step 1: plain' })
  })

  test('currentLogin checks the identifier', async () => {
    expect(await currentLogin(async () => [{ login: 'postgres' }])).toBe('postgres')
    await expect(currentLogin(async () => [{ login: 'Odd Name' }])).rejects.toThrow(BootstrapError)
    await expect(currentLogin(async () => [])).rejects.toThrow(BootstrapError)
  })

  test('resultRows reads both driver shapes', () => {
    expect(resultRows([{ a: 1 }])).toEqual([{ a: 1 }])
    expect(resultRows({ rows: [{ a: 2 }] })).toEqual([{ a: 2 }])
    expect(resultRows({})).toEqual([])
  })
})

/*
 * Transaction-mode safety (ADR 0034): code that the web app and the API run must keep state
 * inside transactions. This scan fails on session-level constructs; the session-only tools
 * (migration runner, bootstrap, probe, dump/restore) are the listed exceptions.
 */
describe('no session-level state in code that may run behind a transaction pooler', () => {
  const ROOT = join(import.meta.dirname, '..', '..', '..')
  const DIRS = ['packages/core/src', 'apps/api/src']
  const ALLOWED = new Set([
    'packages/core/src/db/migrate.ts',
    // PGlite is one embedded session.
    'packages/core/src/db/pglite.ts',
    'packages/core/src/db/portability/checks.ts',
    'packages/core/src/db/portability/dump.ts',
  ])
  const RULES: [string, RegExp][] = [
    ['SET ROLE outside a transaction', /\bset\s+role\b/i],
    ['session-level set_config', /set_config\([^)]*,\s*false\s*\)/i],
    ['session advisory lock', /pg_(try_)?advisory_lock(_shared)?\s*\(/i],
    ['LISTEN/UNLISTEN', /['"`]\s*(UN)?LISTEN\s/i],
    [
      'session SET',
      /['"`]\s*SET\s+(SESSION\s+)?(search_path|statement_timeout|lock_timeout|application_name)\b/i,
    ],
    ['server-side PREPARE', /['"`]\s*PREPARE\s+\w+/i],
    ['temporary table', /CREATE\s+TEMP(ORARY)?\s+TABLE/i],
    ['reserved connection', /\.reserve\(\)/],
  ]
  const files: string[] = []
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.ts')) files.push(p)
    }
  }
  for (const d of DIRS) walk(join(ROOT, d))
  const lines = codeLines(
    ROOT,
    files.filter((f) => !ALLOWED.has(relative(ROOT, f))),
    (line) => line.trim().startsWith('*') || line.trim().startsWith('//'),
  )

  test('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(100)
  })

  test.each(RULES)('%s', (_name, re) => {
    const hits = lines.filter(({ line }) => re.test(line.replace(/set local role/gi, '')))
    expect(hits).toEqual([])
  })
})

/*
 * DATABASE_URL only (ADR 0034): nothing may depend on Supabase-specific services, so the same
 * code and migrations run on any Postgres 16+ with PostGIS. Supabase is a host, not a platform.
 */
describe('no Supabase-only features', () => {
  const ROOT = join(import.meta.dirname, '..', '..', '..')
  const WORKSPACES = [
    '.',
    'apps/web',
    'apps/api',
    'apps/worker',
    'packages/core',
    'packages/contract',
    'packages/crawler',
  ]
  const CODE_DIRS = [
    'apps/web/src',
    'apps/api/src',
    'apps/worker/src',
    'packages/core/src',
    'packages/core/drizzle',
    'packages/core/scripts',
    'packages/core/sql',
    'packages/crawler/src',
    'packages/contract/src',
  ]
  const RULES: [string, RegExp][] = [
    ['supabase-js or another @supabase package', /['"]@supabase\//],
    [
      'Supabase Auth in policies (auth.uid / auth.jwt / auth.role)',
      /\bauth\.(uid|jwt|role|email)\s*\(/i,
    ],
    ['Supabase Storage tables', /\bstorage\.(objects|buckets)\b/i],
    ['Supabase Realtime', /\b(supabase_realtime|realtime\.(messages|subscription|broadcast))\b/i],
    [
      'Supabase-only extensions',
      /create\s+extension[^;]*\b(pg_net|pgsodium|supabase_vault|pg_graphql|pgjwt)\b/i,
    ],
    [
      'the Data API roles granted anything',
      /\bgrant\b[^;]*\bto\s+(anon|authenticated|service_role)\b/i,
    ],
  ]
  const files: string[] = []
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx|mjs|sql)$/.test(p)) files.push(p)
    }
  }
  for (const d of CODE_DIRS) walk(join(ROOT, d))
  const lines = codeLines(ROOT, files, (line) => /^\s*(\*|\/\/|--)/.test(line))

  test('no workspace depends on an @supabase package', () => {
    const deps = WORKSPACES.flatMap((w) => {
      const pkg = JSON.parse(readFileSync(join(ROOT, w, 'package.json'), 'utf8')) as Record<
        string,
        Record<string, string> | undefined
      >
      return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
        .flatMap((k) => Object.keys(pkg[k] ?? {}))
        .filter((d) => d.startsWith('@supabase/'))
        .map((d) => `${w}: ${d}`)
    })
    expect(deps).toEqual([])
  })

  test('scans code, migrations and scripts', () => {
    expect(files.filter((f) => f.endsWith('.sql')).length).toBeGreaterThan(20)
    expect(files.length).toBeGreaterThan(300)
  })

  test.each(RULES)('%s', (_name, re) => {
    const hits = lines.filter(({ line }) => re.test(line))
    expect(hits).toEqual([])
  })
})

describe('CLI arguments', () => {
  test('bootstrap: per-service logins merge their roles; --login gets every role', () => {
    expect(parseBootstrapArgs([])).toEqual({
      logins: [],
      extensionsSchema: undefined,
      print: false,
    })
    const r = parseBootstrapArgs([
      '--api-login',
      'svc',
      '--web-login',
      'svc',
      '--worker-login',
      'wrk',
      '--extensions-schema',
      'gis',
      '--print',
    ])
    expect(r.print).toBe(true)
    expect(r.extensionsSchema).toBe('gis')
    expect(r.logins).toEqual([
      { login: 'svc', roles: rolesFor(['api', 'web']) },
      { login: 'wrk', roles: [...SERVICE_ROLES.worker] },
    ])
    expect(parseBootstrapArgs(['--login', 'postgres']).logins).toEqual([
      { login: 'postgres', roles: [...DB_ROLES] },
    ])
    expect(() => parseBootstrapArgs(['--login', 'postgres.ref'])).toThrow(BootstrapError)
    expect(() => parseBootstrapArgs(['--unknown'])).toThrow()
  })

  test('check: services', () => {
    expect(parseCheckArgs([])).toEqual({ services: ['web', 'api', 'worker'] })
    expect(parseCheckArgs(['--service', 'worker', '--service', 'api'])).toEqual({
      services: ['worker', 'api'],
    })
    expect(() => parseCheckArgs(['--service', 'cron'])).toThrow(BootstrapError)
  })

  test('sql/bootstrap.sql is the current --print output', () => {
    const file = readFileSync(join(import.meta.dirname, '..', 'sql', 'bootstrap.sql'), 'utf8')
    const body = bootstrapStatements({ logins: [{ login: 'postgres', roles: DB_ROLES }] })
      .map((s) => `${s};\n\n`)
      .join('')
    expect(file.replace(/^(--.*\n)+\n/, '')).toBe(`${body}`)
  })
})
