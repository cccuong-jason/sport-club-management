import { randomBytes } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { Database } from '../../src/db/client'
import * as schema from '../../src/db/schema'
import { cleanUp, dropDatabase } from './drop-database'

/*
 * Integration tests against a real Postgres server (ADR 0034): TEST_DATABASE_URL points at a
 * login shaped like Supabase's `postgres` (CREATEROLE, CREATEDB, BYPASSRLS, not superuser).
 * The global setup (real-pg-setup.ts) migrates one template database; every createTestDb()
 * clones it (CREATE DATABASE ... TEMPLATE), which takes milliseconds, and drops it on close.
 *
 * The tests were written against PGlite, whose raw results are `{ rows, affectedRows }`.
 * postgres.js returns an array with `count`; `withRows` adds the PGlite names to every
 * execute() result so the same assertions read both.
 */

/** Migrated once per run by the global setup; every test database is a clone of it. */
export const TEMPLATE_DB = 'scm_test_template'

/** The URL with another database name. */
export function withDatabase(url: string, name: string): string {
  const u = new URL(url)
  u.pathname = `/${name}`
  return u.toString()
}

function addRowNames<T>(result: T): T {
  if (Array.isArray(result) && !('rows' in result)) {
    const count = (result as unknown as { count?: number }).count
    Object.defineProperty(result, 'rows', { value: result, enumerable: false })
    Object.defineProperty(result, 'affectedRows', { value: count ?? 0, enumerable: false })
  }
  return result
}

type Executes = {
  execute: (q: never) => PromiseLike<unknown>
  transaction: (fn: (tx: never) => Promise<unknown>, cfg?: never) => Promise<unknown>
}

/** Patches execute() (and execute() of every transaction and savepoint) to add PGlite names. */
function withRows<T extends object>(d: T): T {
  const target = d as unknown as Executes
  const execute = target.execute.bind(target)
  target.execute = ((q: never) => Promise.resolve(execute(q)).then(addRowNames)) as never
  const transaction = target.transaction.bind(target)
  target.transaction = ((fn: (tx: never) => Promise<unknown>, cfg?: never) =>
    transaction((tx: never) => fn(withRows(tx as object) as never), cfg)) as never
  return d
}

/** The subset of PGlite's client API the tests use, over postgres.js. */
function clientShim(sqlClient: postgres.Sql) {
  return {
    async query<R>(text: string, params: unknown[] = []) {
      const rows = await sqlClient.unsafe(text, params as postgres.ParameterOrJSON<never>[])
      return { rows: [...rows] as R[], affectedRows: rows.count ?? 0 }
    },
    async exec(text: string) {
      await sqlClient.unsafe(text)
      return []
    },
  }
}

async function createDatabaseRetrying(admin: postgres.Sql, name: string, template: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await admin.unsafe(`create database ${name} template ${template}`)
      return
    } catch (e) {
      // 55006: the template is busy (another clone in progress on some versions).
      if ((e as { code?: string }).code !== '55006' || attempt >= 20) throw e
      await new Promise((r) => setTimeout(r, 100 + attempt * 50))
    }
  }
}

export async function createPgTestDb(url: string) {
  const template = TEMPLATE_DB
  const name = `scm_t_${randomBytes(8).toString('hex')}`
  const admin = postgres(url, { max: 1, onnotice: () => {} })
  try {
    await createDatabaseRetrying(admin, name, template)
  } finally {
    await admin.end()
  }
  const client = postgres(withDatabase(url, name), { max: 4, onnotice: () => {} })
  const raw = withRows(drizzle(client, { schema }))
  return {
    db: raw as unknown as Database,
    raw,
    client: clientShim(client),
    async close() {
      await cleanUp(`disconnect from ${name}`, () => client.end())
      const admin = postgres(url, { max: 1, onnotice: () => {} })
      await cleanUp(`drop ${name}`, () => dropDatabase((s) => admin.unsafe(s), name))
      await cleanUp('disconnect', () => admin.end())
    },
  }
}
