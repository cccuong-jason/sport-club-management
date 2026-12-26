/*
 * Dropping a test database on a real server. `with (force)` ends the sessions still in it, but the
 * test login is no superuser: while autovacuum (which runs as one) is in the database, Postgres
 * refuses with 42501, "permission denied to terminate process". It leaves by itself soon.
 */

const REFUSED = '42501'
/** About 12 s of waiting in all, well inside the hook timeout. */
const ATTEMPTS = 20

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Runs one statement, e.g. `(text) => sql.unsafe(text)`. */
type Run = (statement: string) => PromiseLike<unknown>

/** Drops the database; tries again only when the server refused to end a process in it. */
export async function dropDatabase(run: Run, name: string, wait = sleep): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await run(`drop database if exists ${name} with (force)`)
      return
    } catch (e) {
      if ((e as { code?: string }).code !== REFUSED || attempt >= ATTEMPTS) throw e
      await wait(100 + attempt * 50)
    }
  }
}

/**
 * Runs a cleanup step and reports its failure instead of throwing it. Tests close their database in
 * `finally`: an error thrown there would replace the test's own. What is left behind is dropped by
 * the next run's setup. On GitHub the report is a warning on the run.
 */
export async function cleanUp(
  what: string,
  step: () => Promise<unknown>,
  report: (line: string) => void = console.error,
): Promise<void> {
  try {
    await step()
  } catch (e) {
    const line = `Test cleanup failed (${what}): ${String(e).replaceAll('\n', ' ')}`
    report(process.env.GITHUB_ACTIONS ? `::warning title=Test cleanup::${line}` : line)
  }
}
