import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SqlRunner } from './bootstrap'
import { EXPECTED_MIGRATIONS, type ExtensionInfo } from './checks'
import { DB_EXTENSIONS, QUEUE_SCHEMA } from './roles'

/*
 * Moving the data between Postgres servers (ADR 0034), e.g. Supabase -> self-managed Postgres.
 *
 * Export: one REPEATABLE READ snapshot; the manifest (row counts per table, migration journal,
 * extensions, server version) is read inside it and pg_dump dumps the data of our tables from
 * the same snapshot (`--snapshot`), so counts and data agree. Data only, no schema, no owners,
 * no grants: the target gets its schema from our migrations, never from the source.
 *
 * Import: the target must be fresh (no migration journal). Bootstrap + migrations of this
 * build (which must match the dump's journal), then the seed rows some migrations insert are
 * truncated, RLS FORCE and user triggers are switched off for the load (the owner is not a
 * superuser on managed servers, and the outbox trigger must not fire for history), pg_restore
 * loads the data in one transaction, everything is switched back, ANALYZE, and the target is
 * verified against the manifest. The PostGIS schema may differ between the two servers.
 *
 * Passwords never go on a command line: the tools get the URL without its password and the
 * password in PGPASSWORD.
 */

export const DUMP_FORMAT = 'scm-dump-v1'
export const DATA_FILE = 'data.dump'
export const QUEUE_FILE = 'queue.dump'
export const MANIFEST_FILE = 'manifest.json'

export type DumpFile = { name: string; sha256: string; bytes: number }

export type DumpManifest = {
  format: typeof DUMP_FORMAT
  createdAt: string
  serverVersionNum: number
  migrations: { count: number; latest: number; hashes: string[] }
  extensions: ExtensionInfo[]
  /** Our tables in `public`, with exact row counts in the dump's snapshot. */
  tables: { name: string; rows: number }[]
  sequences: string[]
  files: { data: DumpFile; queue: DumpFile | null }
}

export class DumpError extends Error {
  constructor(
    readonly code:
      | 'tool_failed'
      | 'dump_corrupt'
      | 'dump_format_unknown'
      | 'migration_version_mismatch'
      | 'target_not_empty'
      | 'verification_failed',
    readonly detail: string,
  ) {
    super(`${code}: ${detail}`)
    this.name = 'DumpError'
  }
}

/** Runs an external tool; resolves on exit code 0. Injected so tests can fake pg_dump. */
export type ToolRunner = (
  tool: 'pg_dump' | 'pg_restore',
  args: string[],
  env: Record<string, string>,
) => Promise<void>

/** The URL without its password, and PGPASSWORD for the child process. */
export function toolConnection(url: string): { uri: string; env: Record<string, string> } {
  const u = new URL(url)
  const password = decodeURIComponent(u.password)
  u.password = ''
  return { uri: u.toString(), env: password ? { PGPASSWORD: password } : {} }
}

export function pgDumpDataArgs(o: {
  uri: string
  snapshot: string
  file: string
  tables: readonly string[]
}): string[] {
  return [
    `--dbname=${o.uri}`,
    `--snapshot=${o.snapshot}`,
    '--format=custom',
    '--data-only',
    '--no-owner',
    '--no-privileges',
    '--compress=6',
    `--file=${o.file}`,
    ...o.tables.map((t) => `--table=public.${t}`),
  ]
}

export function pgDumpQueueArgs(o: { uri: string; snapshot: string; file: string }): string[] {
  return [
    `--dbname=${o.uri}`,
    `--snapshot=${o.snapshot}`,
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    '--compress=6',
    `--schema=${QUEUE_SCHEMA}`,
    `--file=${o.file}`,
  ]
}

export function pgRestoreDataArgs(o: { uri: string; file: string }): string[] {
  return [
    `--dbname=${o.uri}`,
    '--data-only',
    '--no-owner',
    '--no-privileges',
    '--single-transaction',
    '--exit-on-error',
    o.file,
  ]
}

export function pgRestoreQueueArgs(o: { uri: string; file: string }): string[] {
  return [
    `--dbname=${o.uri}`,
    '--no-owner',
    '--no-privileges',
    '--single-transaction',
    '--exit-on-error',
    o.file,
  ]
}

/** Our tables and sequences in public: not part of an extension (spatial_ref_sys stays out). */
const OWN_RELATIONS = (kinds: string) => `
  select c.relname as name from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relkind in (${kinds})
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass
                    and d.objid = c.oid and d.deptype = 'e')
  order by c.relname`

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`

/** Reads the manifest facts (call inside the export snapshot). */
export async function readManifestFacts(
  run: SqlRunner,
): Promise<Omit<DumpManifest, 'format' | 'createdAt' | 'files'>> {
  const [v] = await run(`select current_setting('server_version_num')::int as v`)
  const tables = (await run(OWN_RELATIONS(`'r', 'p'`))).map((r) => String(r.name))
  const sequences = (await run(OWN_RELATIONS(`'S'`))).map((r) => String(r.name))
  const counts: { name: string; rows: number }[] = []
  for (const t of tables) {
    const [c] = await run(`select count(*)::bigint::text as n from public.${quoteIdent(t)}`)
    counts.push({ name: t, rows: Number(c!.n) })
  }
  const journal = await run(
    `select hash, created_at::text as at from drizzle.__drizzle_migrations order by created_at, id`,
  )
  const extensions = (
    await run(
      `select e.extname as name, n.nspname as schema, e.extversion as version
       from pg_extension e join pg_namespace n on n.oid = e.extnamespace
       where e.extname in (${DB_EXTENSIONS.map((e) => `'${e}'`).join(', ')}) order by 1`,
    )
  ).map((r) => ({ name: String(r.name), schema: String(r.schema), version: String(r.version) }))
  return {
    serverVersionNum: Number(v!.v),
    migrations: {
      count: journal.length,
      latest: journal.length ? Math.max(...journal.map((r) => Number(r.at))) : 0,
      hashes: journal.map((r) => String(r.hash)),
    },
    extensions,
    tables: counts,
    sequences,
  }
}

async function fileInfo(dir: string, name: string): Promise<DumpFile> {
  const path = join(dir, name)
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    createReadStream(path)
      .on('data', (c) => hash.update(c))
      .on('end', () => resolve())
      .on('error', reject)
  })
  return { name, sha256: hash.digest('hex'), bytes: (await stat(path)).size }
}

export type ExportOptions = {
  url: string
  /** A single-connection runner on `url` (the snapshot must stay open while pg_dump runs). */
  run: SqlRunner
  outDir: string
  includeQueue?: boolean
  tool: ToolRunner
  now?: () => Date
}

export async function exportDatabase(o: ExportOptions): Promise<DumpManifest> {
  await mkdir(o.outDir, { recursive: true })
  const { uri, env } = toolConnection(o.url)
  await o.run('begin isolation level repeatable read read only')
  try {
    const [snap] = await o.run('select pg_export_snapshot() as id')
    const snapshot = String(snap!.id)
    const facts = await readManifestFacts(o.run)
    const dataPath = join(o.outDir, DATA_FILE)
    await o.tool(
      'pg_dump',
      pgDumpDataArgs({
        uri,
        snapshot,
        file: dataPath,
        tables: [...facts.tables.map((t) => t.name), ...facts.sequences],
      }),
      env,
    )
    let queue: DumpFile | null = null
    if (o.includeQueue) {
      const [q] = await o.run(`select to_regnamespace('${QUEUE_SCHEMA}') is not null as present`)
      if (q?.present) {
        await o.tool(
          'pg_dump',
          pgDumpQueueArgs({ uri, snapshot, file: join(o.outDir, QUEUE_FILE) }),
          env,
        )
        queue = await fileInfo(o.outDir, QUEUE_FILE)
      }
    }
    const manifest: DumpManifest = {
      format: DUMP_FORMAT,
      createdAt: (o.now ?? (() => new Date()))().toISOString(),
      ...facts,
      files: { data: await fileInfo(o.outDir, DATA_FILE), queue },
    }
    await writeFile(join(o.outDir, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`)
    return manifest
  } finally {
    await o.run('rollback')
  }
}

/** Reads and checks a dump directory: known format, files intact. */
export async function readDump(dir: string): Promise<DumpManifest> {
  let manifest: DumpManifest
  try {
    manifest = JSON.parse(await readFile(join(dir, MANIFEST_FILE), 'utf8')) as DumpManifest
  } catch {
    throw new DumpError('dump_corrupt', `${MANIFEST_FILE} is missing or not JSON`)
  }
  if (manifest.format !== DUMP_FORMAT)
    throw new DumpError('dump_format_unknown', String(manifest.format))
  for (const f of [manifest.files.data, manifest.files.queue]) {
    if (!f) continue
    let actual: DumpFile
    try {
      actual = await fileInfo(dir, f.name)
    } catch {
      throw new DumpError('dump_corrupt', `${f.name} is missing`)
    }
    if (actual.sha256 !== f.sha256 || actual.bytes !== f.bytes) {
      throw new DumpError('dump_corrupt', `${f.name} does not match the manifest`)
    }
  }
  return manifest
}

/** This build can import only a dump made at the same migration version. */
export function assertSameMigrations(
  m: DumpManifest,
  expected: { count: number; latest: number } = EXPECTED_MIGRATIONS,
) {
  if (m.migrations.count !== expected.count || m.migrations.latest !== expected.latest) {
    throw new DumpError(
      'migration_version_mismatch',
      `dump has ${m.migrations.count} migrations, this build ${expected.count}`,
    )
  }
}

export type VerifyMismatch =
  | { kind: 'rows'; table: string; expected: number; actual: number | null }
  | { kind: 'migrations'; expected: number; actual: number }
  | { kind: 'extension'; name: string; expected: string; actual: string | null }

export type VerifyReport = {
  ok: boolean
  mismatches: VerifyMismatch[]
  /** Source and target PostGIS versions, for the runbook log (a major change is allowed). */
  postgis: { source: string | null; target: string | null }
}

/**
 * Compares a live database with a manifest: row counts per table, the migration journal
 * (same hashes in the same order), and that each extension exists (its schema may differ).
 */
export async function verifyAgainstManifest(
  run: SqlRunner,
  m: DumpManifest,
): Promise<VerifyReport> {
  const facts = await readManifestFacts(run)
  const mismatches: VerifyMismatch[] = []
  const actual = new Map(facts.tables.map((t) => [t.name, t.rows]))
  for (const t of m.tables) {
    const a = actual.get(t.name)
    if (a !== t.rows) {
      mismatches.push({ kind: 'rows', table: t.name, expected: t.rows, actual: a ?? null })
    }
  }
  if (facts.migrations.hashes.join() !== m.migrations.hashes.join()) {
    mismatches.push({
      kind: 'migrations',
      expected: m.migrations.count,
      actual: facts.migrations.count,
    })
  }
  for (const e of m.extensions) {
    const found = facts.extensions.find((x) => x.name === e.name)
    if (!found)
      mismatches.push({ kind: 'extension', name: e.name, expected: e.version, actual: null })
  }
  const pg = (list: ExtensionInfo[]) => list.find((e) => e.name === 'postgis')?.version ?? null
  return {
    ok: mismatches.length === 0,
    mismatches,
    postgis: { source: pg(m.extensions), target: pg(facts.extensions) },
  }
}

export type ImportOptions = {
  url: string
  /** A single-connection runner on `url`. */
  run: SqlRunner
  inDir: string
  tool: ToolRunner
  /** Bootstrap + migrations on the target (runMigrations in production). */
  migrate: () => Promise<void>
  log?: (event: Record<string, unknown>) => void
}

export async function importDatabase(o: ImportOptions): Promise<VerifyReport> {
  const log = o.log ?? (() => {})
  const m = await readDump(o.inDir)
  assertSameMigrations(m)
  const [journal] = await o.run(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  )
  if (journal?.present) {
    throw new DumpError('target_not_empty', 'the target already has a migration journal')
  }
  if (m.files.queue) {
    const [q] = await o.run(`select to_regnamespace('${QUEUE_SCHEMA}') is not null as present`)
    if (q?.present) throw new DumpError('target_not_empty', `schema ${QUEUE_SCHEMA} exists`)
  }

  await o.migrate()
  log({ event: 'import_migrated', migrations: m.migrations.count })

  const tables = m.tables.map((t) => t.name)
  const list = tables.map((t) => `public.${quoteIdent(t)}`).join(', ')
  // Migrations may seed rows (job definitions); the dump carries the source's copy of them.
  if (tables.length) await o.run(`truncate ${list}`)
  const forced = (
    await o.run(
      `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relforcerowsecurity`,
    )
  ).map((r) => String(r.name))
  const { uri, env } = toolConnection(o.url)
  try {
    for (const t of forced)
      await o.run(`alter table public.${quoteIdent(t)} no force row level security`)
    for (const t of tables) await o.run(`alter table public.${quoteIdent(t)} disable trigger user`)
    await o.tool(
      'pg_restore',
      pgRestoreDataArgs({ uri, file: join(o.inDir, m.files.data.name) }),
      env,
    )
    log({ event: 'import_data_loaded', tables: tables.length })
    if (m.files.queue) {
      await o.tool(
        'pg_restore',
        pgRestoreQueueArgs({ uri, file: join(o.inDir, m.files.queue.name) }),
        env,
      )
      log({ event: 'import_queue_loaded' })
    }
  } finally {
    for (const t of tables) await o.run(`alter table public.${quoteIdent(t)} enable trigger user`)
    for (const t of forced)
      await o.run(`alter table public.${quoteIdent(t)} force row level security`)
  }
  await o.run('analyze')
  const report = await verifyAgainstManifest(o.run, m)
  log({ event: 'import_verified', ok: report.ok, mismatches: report.mismatches.length })
  return report
}
