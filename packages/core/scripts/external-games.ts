/**
 * The switch of games from other sites (ADR 0074): reading them and showing them, both or none.
 *   pnpm --filter @scm/core external-games status
 *   pnpm --filter @scm/core external-games on [--as owner]
 *   pnpm --filter @scm/core external-games off [--as owner]
 * Audited as `cli:<name>`. Uses DATABASE_MIGRATION_URL (or DATABASE_URL); the login must be
 * granted scm_ops_portal.
 */
import { connectPostgres } from '../src/db/postgres'
import { externalGamesEnabled, setExternalGamesEnabled } from '../src/external-games'

const [command, flag, name = 'owner', ...rest] = process.argv.slice(2)
if (
  !['on', 'off', 'status'].includes(command ?? '') ||
  (flag !== undefined && (flag !== '--as' || command === 'status')) ||
  (flag === '--as' && process.argv[4] === undefined) ||
  rest.length > 0
) {
  console.error('usage: external-games on|off [--as <name>] | external-games status')
  process.exit(2)
}
const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL
if (!url || url.startsWith('pglite:')) {
  console.error('external-games: set DATABASE_MIGRATION_URL or DATABASE_URL to a postgres:// URL')
  process.exit(1)
}
const conn = connectPostgres(url, { max: 1 })
try {
  const changed =
    command === 'status'
      ? false
      : await setExternalGamesEnabled(
          conn.db,
          { kind: 'cli', name, role: 'admin' },
          command === 'on',
        )
  const enabled = await externalGamesEnabled(conn.db)
  console.log(JSON.stringify({ event: 'external_games', enabled, changed }))
} catch (e) {
  const code = (e as { problemCode?: string }).problemCode
  console.error(`external-games: ${code ?? (e instanceof Error ? e.name : 'error')}`)
  process.exitCode = 1
} finally {
  await conn.end()
}
