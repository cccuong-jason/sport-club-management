import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { opsAuditLog } from '../../db/ops-portal-schema'
import { users } from '../../db/schema'
import { clampLimit } from '../domain/cursor'
import { withOpsPortal } from './tx'

export type AuditView = {
  id: string
  actor: string
  /** The staff member's display name, when the actor is staff and still a user. */
  actorName: string | null
  action: string
  targetType: string
  targetId: string
  before: unknown
  after: unknown
  at: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The audit log, newest first (UUIDv7 ids order by time), optionally for one target. */
export async function listAuditLog(
  db: Database,
  q: { cursor?: string; limit?: number; targetType?: string; targetId?: string } = {},
): Promise<{ items: AuditView[]; nextCursor: string | null }> {
  if (q.cursor !== undefined && !UUID.test(q.cursor)) return { items: [], nextCursor: null }
  const limit = clampLimit(q.limit)
  const { rows, names } = await withOpsPortal(db, async (tx) => {
    const rows = await tx
      .select()
      .from(opsAuditLog)
      .where(
        and(
          q.cursor ? lt(opsAuditLog.id, q.cursor) : undefined,
          q.targetType ? eq(opsAuditLog.targetType, q.targetType) : undefined,
          q.targetId ? eq(opsAuditLog.targetId, q.targetId) : undefined,
        ),
      )
      .orderBy(desc(opsAuditLog.id))
      .limit(limit + 1)
    const ids = [
      ...new Set(
        rows
          .map((r) => r.actor.slice('staff:'.length))
          .filter((id, i) => rows[i]!.actor.startsWith('staff:') && UUID.test(id)),
      ),
    ]
    const names = ids.length
      ? await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ids))
      : []
    return { rows, names: new Map(names.map((n) => [`staff:${n.id}`, n.name])) }
  })
  const page = rows.slice(0, limit)
  return {
    items: page.map((r) => ({
      id: r.id,
      actor: r.actor,
      actorName: names.get(r.actor) ?? null,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      before: r.before ?? null,
      after: r.after ?? null,
      at: r.at.toISOString(),
    })),
    nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
  }
}
