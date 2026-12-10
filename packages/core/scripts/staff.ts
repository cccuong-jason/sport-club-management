/**
 * Staff roles of the ops portal (ADR 0044). The only way to grant them; every change is
 * audited as `cli:<name>`.
 *   pnpm --filter @scm/core staff grant --email a@b.vn --role admin [--as owner]
 *   pnpm --filter @scm/core staff revoke --email a@b.vn
 *   pnpm --filter @scm/core staff list
 * Uses DATABASE_MIGRATION_URL (or DATABASE_URL); the login must be granted scm_ops_portal.
 */
import { connectPostgres } from '../src/db/postgres'
import {
  grantStaff,
  listStaff,
  parseStaffArgs,
  revokeStaff,
  STAFF_CLI_USAGE,
  StaffCliError,
} from '../src/ops-portal'

let command
try {
  command = parseStaffArgs(process.argv.slice(2))
} catch (e) {
  if (!(e instanceof StaffCliError)) throw e
  console.error(`staff: ${e.code}\n${STAFF_CLI_USAGE}`)
  process.exit(2)
}
const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL
if (!url || url.startsWith('pglite:')) {
  console.error('staff: set DATABASE_MIGRATION_URL or DATABASE_URL to a postgres:// URL')
  process.exit(1)
}
const conn = connectPostgres(url, { max: 1 })
try {
  if (command.kind === 'list') {
    for (const s of await listStaff(conn.db)) {
      console.log(
        JSON.stringify({
          email: s.email,
          role: s.role,
          grantedBy: s.grantedBy,
          grantedAt: s.grantedAt,
        }),
      )
    }
  } else if (command.kind === 'grant') {
    const r = await grantStaff(conn.db, { kind: 'cli', name: command.as, role: 'admin' }, command)
    console.log(
      JSON.stringify({
        event: 'staff_granted',
        email: command.email,
        role: r.role,
        previous: r.previous,
      }),
    )
  } else {
    const removed = await revokeStaff(
      conn.db,
      { kind: 'cli', name: command.as, role: 'admin' },
      command,
    )
    console.log(
      JSON.stringify({
        event: removed ? 'staff_revoked' : 'staff_not_found',
        email: command.email,
      }),
    )
  }
} catch (e) {
  const code = (e as { problemCode?: string }).problemCode
  console.error(`staff: ${code ?? (e instanceof Error ? e.name : 'error')}`)
  process.exitCode = 1
} finally {
  await conn.end()
}
