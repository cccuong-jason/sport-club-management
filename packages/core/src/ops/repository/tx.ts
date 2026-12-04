import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'

/** Database roles of the ops module (drizzle/0024_ops_rls.sql). */
export type OpsRole = 'scm_scheduler' | 'scm_ops_reader' | 'scm_retention' | 'scm_app'

/** One transaction as `role`, with no club and no user: ops data is global. */
export function withOpsRole<T>(
  db: Database,
  role: OpsRole,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${role}`))
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true)`,
    )
    return fn(tx)
  })
}
