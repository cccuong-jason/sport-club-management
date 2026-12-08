import { parseArgs } from 'node:util'
import { connectPostgres, getCoverageReport, refreshCoverage, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import { loadRegistryConfig } from '@scm/crawler'
import { coverageClassifier, coverageTable } from './coverage'
import { directoryHosts } from './registry'

/*
 * pnpm --filter @scm/worker coverage [--province <id>] [--refresh] [--json]
 *
 * Prints the coverage report (ADR 0036) from the projection: nationwide, or one province.
 * The projection is rebuilt by the crawl_coverage_refresh job; --refresh rebuilds it first
 * (the same code, in this process). Reads only pre-aggregated rows, so it is cheap at any size.
 */

const HELP = `Usage: coverage [--province <id>] [--refresh] [--json]

  --province <id>   One province (area id from config/areas.json, or "unknown")
  --refresh         Rebuild the projection before reading it
  --json            Print the report as JSON instead of tables
`

const PROVINCE = /^[a-z0-9][a-z0-9-]{0,63}$/

export type CoverageIo = { out: (s: string) => void; err: (s: string) => void }
export type OpenDb = (url: string) => Promise<{ db: Database; close: () => Promise<void> }>

/** DATABASE_URL: Postgres, or pglite://<dir> (migrated on open) for a local database. */
export const openDatabaseUrl: OpenDb = async (url) => {
  if (url.startsWith('pglite://')) {
    const { db, client } = await openPglite(url)
    await migratePglite(db)
    return { db, close: () => client.close() }
  }
  const { db, end } = connectPostgres(url, { max: 2 })
  return { db, close: end }
}

export async function coverageMain(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: CoverageIo,
  open: OpenDb = openDatabaseUrl,
): Promise<number> {
  let args: { province?: string; refresh?: boolean; json?: boolean; help?: boolean }
  try {
    args = parseArgs({
      args: argv,
      options: {
        province: { type: 'string' },
        refresh: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
    }).values
  } catch (e) {
    io.err(`${(e as Error).message}\n\n${HELP}`)
    return 2
  }
  if (args.help) {
    io.out(HELP)
    return 0
  }
  if (args.province !== undefined && !PROVINCE.test(args.province)) {
    io.err(`--province: not an area id: ${JSON.stringify(args.province)}\n\n${HELP}`)
    return 2
  }
  const url = env.DATABASE_URL
  if (!url) {
    io.err('database_not_configured: set DATABASE_URL\n')
    return 2
  }
  const { db, close } = await open(url)
  try {
    if (args.refresh) {
      const classifier = coverageClassifier(directoryHosts(loadRegistryConfig().sources))
      const r = await refreshCoverage(db, { classifier, now: new Date() })
      io.err(`${JSON.stringify({ event: 'coverage_refreshed', ...r })}\n`)
    }
    const report = await getCoverageReport(db, { provinceId: args.province ?? null, as: 'worker' })
    io.out(args.json ? `${JSON.stringify(report, null, 2)}\n` : `${coverageTable(report)}\n`)
    return 0
  } finally {
    await close()
  }
}
