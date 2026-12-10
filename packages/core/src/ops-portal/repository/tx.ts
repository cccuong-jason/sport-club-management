import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { opsAuditLog } from '../../db/ops-portal-schema'
import { actorName, type OpsActor } from '../domain/actor'

/** One transaction as scm_ops_portal (drizzle/0044_ops_portal_rls.sql), with no club or user. */
export function withOpsPortal<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_ops_portal`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true)`,
    )
    return fn(tx)
  })
}

export type AuditEntry = {
  action: string
  targetType: string
  targetId: string
  before?: unknown
  after?: unknown
}

/** Appends to ops_audit_log inside the caller's transaction (role scm_ops_portal). */
export async function audit(tx: Tx, actor: OpsActor, e: AuditEntry): Promise<void> {
  await tx.insert(opsAuditLog).values({
    actor: actorName(actor),
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    before: e.before === undefined ? null : (JSON.parse(JSON.stringify(e.before)) as unknown),
    after: e.after === undefined ? null : (JSON.parse(JSON.stringify(e.after)) as unknown),
  })
}

/** An audit row in its own transaction, for writes that committed in another role's. */
export function auditAfter(db: Database, actor: OpsActor, e: AuditEntry): Promise<void> {
  return withOpsPortal(db, (tx) => audit(tx, actor, e))
}
