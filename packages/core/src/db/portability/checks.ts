import journal from '../../../drizzle/meta/_journal.json'
import type { SqlRunner } from './bootstrap'
import { DB_EXTENSIONS, DB_ROLES, rolesFor, type DbRole, type Service } from './roles'

/*
 * Startup and deployment checks (ADR 0034). Each problem is a code plus a non-secret detail;
 * the worker and the API refuse to start on any problem, `pnpm db:check` prints them.
 */

export type DbProblemCode =
  | 'extension_missing'
  | 'extension_not_on_search_path'
  | 'role_missing'
  | 'role_not_granted'
  | 'migrations_missing'
  | 'migrations_behind'
  | 'migrations_ahead'
  | 'session_state_not_kept'

export type DbProblem = { code: DbProblemCode; detail: string }

export type ExtensionInfo = { name: string; schema: string; version: string }

export type DbCheckReport = {
  ok: boolean
  problems: DbProblem[]
  serverVersionNum: number
  login: string
  extensions: ExtensionInfo[]
  migrations: { applied: number; expected: number; latestApplied: number | null }
}

/** The migrations this build ships: count and the `when` of the newest (drizzle's created_at). */
export const EXPECTED_MIGRATIONS = {
  count: journal.entries.length,
  latest: Math.max(...journal.entries.map((e) => e.when)),
  latestTag: journal.entries[journal.entries.length - 1]!.tag,
}

/** Resolvable through search_path, the way unqualified names in queries resolve. */
const PROBES: Record<(typeof DB_EXTENSIONS)[number], string> = {
  postgis: `to_regtype('geography') is not null and to_regprocedure('st_makepoint(double precision,double precision)') is not null`,
  pg_trgm: `to_regprocedure('similarity(text,text)') is not null`,
}

export type CheckOptions = {
  /** Services this login serves; their roles must be grantable. Default: every role. */
  services?: readonly Service[]
  /** Expected migrations (tests pass their own). */
  expected?: { count: number; latest: number }
  /** A drizzle.__drizzle_migrations newer than this build is a problem (default true). */
  refuseAhead?: boolean
}

export async function checkDatabase(
  run: SqlRunner,
  opts: CheckOptions = {},
): Promise<DbCheckReport> {
  const problems: DbProblem[] = []
  const [base] = await run(
    `select current_user as login, current_setting('server_version_num')::int as v`,
  )
  const login = String(base!.login)
  const serverVersionNum = Number(base!.v)

  const extRows = await run(
    `select e.extname as name, n.nspname as schema, e.extversion as version
     from pg_extension e join pg_namespace n on n.oid = e.extnamespace
     where e.extname in (${DB_EXTENSIONS.map((e) => `'${e}'`).join(', ')}) order by e.extname`,
  )
  const extensions = extRows.map((r) => ({
    name: String(r.name),
    schema: String(r.schema),
    version: String(r.version),
  }))
  for (const ext of DB_EXTENSIONS) {
    if (!extensions.some((e) => e.name === ext)) {
      problems.push({ code: 'extension_missing', detail: ext })
      continue
    }
    const [r] = await run(`select (${PROBES[ext]}) as ok`)
    if (!r?.ok) problems.push({ code: 'extension_not_on_search_path', detail: ext })
  }

  const wanted: DbRole[] = opts.services ? rolesFor(opts.services) : [...DB_ROLES]
  const privilege = serverVersionNum >= 160000 ? 'SET' : 'MEMBER'
  const roleRows = await run(
    `select r.name, exists (select 1 from pg_roles where rolname = r.name) as present,
            case when exists (select 1 from pg_roles where rolname = r.name)
                 then pg_has_role(current_user, r.name, '${privilege}') else false end as granted
     from unnest(array[${wanted.map((r) => `'${r}'`).join(', ')}]::text[]) as r(name)`,
  )
  for (const r of roleRows) {
    if (!r.present) problems.push({ code: 'role_missing', detail: String(r.name) })
    else if (!r.granted) problems.push({ code: 'role_not_granted', detail: String(r.name) })
  }

  const expected = opts.expected ?? EXPECTED_MIGRATIONS
  const [journalTable] = await run(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  )
  let applied = 0
  let latestApplied: number | null = null
  if (!journalTable?.present) {
    problems.push({ code: 'migrations_missing', detail: `expected ${expected.count}` })
  } else {
    const [m] = await run(
      `select count(*)::int as n, max(created_at)::text as latest from drizzle.__drizzle_migrations`,
    )
    applied = Number(m!.n)
    latestApplied = m!.latest === null ? null : Number(m!.latest)
    if (latestApplied === null || latestApplied < expected.latest || applied < expected.count) {
      problems.push({
        code: 'migrations_behind',
        detail: `applied ${applied}, expected ${expected.count}`,
      })
    } else if (
      (opts.refuseAhead ?? true) &&
      (latestApplied > expected.latest || applied > expected.count)
    ) {
      problems.push({
        code: 'migrations_ahead',
        detail: `applied ${applied}, this build knows ${expected.count}`,
      })
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    serverVersionNum,
    login,
    extensions,
    migrations: { applied, expected: expected.count, latestApplied },
  }
}

/**
 * Session probe for the worker: sets a session setting and reads it back on the same
 * connection a few times. Behind a transaction pooler the reads may land on another server
 * session and miss it. Run it on a single-connection client (max 1). A pass is not a proof
 * (an idle pooler may hand back the same session), which is why the URL check comes first.
 */
export async function probeSessionState(run: SqlRunner, reads = 3): Promise<DbProblem | null> {
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  // Session-level on purpose: this is the probe for session state.
  await run(`select set_config('scm.session_probe', '${nonce}', false)`)
  for (let i = 0; i < reads; i++) {
    const [r] = await run(`select current_setting('scm.session_probe', true) as v`)
    if (r?.v !== nonce) {
      return {
        code: 'session_state_not_kept',
        detail: 'a session setting was lost between statements',
      }
    }
  }
  return null
}

/** One line per problem, for logs and the CLI. */
export function formatProblems(problems: readonly DbProblem[]): string[] {
  return problems.map((p) => `${p.code}: ${p.detail}`)
}
