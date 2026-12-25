import postgres from 'postgres'
import { runMigrations } from '../../src/db/migrate'
import { cleanUp, dropDatabase } from './drop-database'
import { TEMPLATE_DB, withDatabase } from './real-pg'

/*
 * Vitest global setup for TEST_DATABASE_URL runs: (re)creates the template database, runs the
 * production migration path on it (bootstrap, migrations, bootstrap); test files clone it.
 * Without TEST_DATABASE_URL it does nothing (the PGlite default).
 */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL
  if (!url) return
  const template = TEMPLATE_DB
  const admin = postgres(url, { max: 1, onnotice: () => {} })
  try {
    const stale = await admin.unsafe<{ datname: string }[]>(
      `select datname from pg_database where datname like 'scm\\_t\\_%' or datname = '${template}'`,
    )
    for (const { datname } of stale) {
      await dropDatabase((s) => admin.unsafe(s), datname)
    }
    await admin.unsafe(`create database ${template}`)
  } finally {
    await admin.end()
  }
  await runMigrations(withDatabase(url, template), {
    extensionsSchema: process.env.TEST_EXTENSIONS_SCHEMA || 'extensions',
  })
  return async () => {
    const drop = postgres(url, { max: 1, onnotice: () => {} })
    await cleanUp(`drop ${template}`, () => dropDatabase((s) => drop.unsafe(s), template))
    await cleanUp('disconnect', () => drop.end())
  }
}
