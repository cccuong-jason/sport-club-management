import {
  checkDatabase,
  formatProblems,
  probeSessionState,
  type CheckOptions,
  type DbProblem,
} from './checks'
import type { SqlRunner } from './bootstrap'

/** A service refuses to start on a database that fails its checks (ADR 0034). */
export class DatabaseStartupError extends Error {
  readonly code = 'database_check_failed'
  constructor(readonly problems: DbProblem[]) {
    super(`database_check_failed: ${formatProblems(problems).join('; ')}`)
    this.name = 'DatabaseStartupError'
  }
}

/**
 * Runs checkDatabase and, when `probe` is given (a single-connection runner), the session
 * probe. Throws DatabaseStartupError listing every problem; returns the report otherwise.
 */
export async function assertDatabaseReady(
  run: SqlRunner,
  opts: CheckOptions & { probe?: SqlRunner } = {},
) {
  const report = await checkDatabase(run, opts)
  const problems = [...report.problems]
  if (opts.probe) {
    const p = await probeSessionState(opts.probe)
    if (p) problems.push(p)
  }
  if (problems.length) throw new DatabaseStartupError(problems)
  return report
}

/** DB_STARTUP_CHECK: on unless `false` or `0`. */
export function startupCheckEnabled(value: string | undefined): boolean {
  return !['false', '0'].includes((value ?? '').trim().toLowerCase())
}
