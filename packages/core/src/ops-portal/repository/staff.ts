import { asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { staffMembers } from '../../db/ops-portal-schema'
import { users } from '../../db/schema'
import { isStaffRole, type OpsActor, type StaffRole } from '../domain/actor'
import { OpsPortalError } from '../domain/errors'
import { audit, withOpsPortal } from './tx'

/*
 * Staff roles (ADR 0044). Reads happen on every portal request; grants and revocations come
 * only from the `staff` CLI (packages/core/scripts/staff.ts): no HTTP route calls them.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The user's staff role, or null when they are not staff. */
export async function getStaffRole(db: Database, userId: string): Promise<StaffRole | null> {
  if (!UUID.test(userId)) return null
  const [row] = await withOpsPortal(db, (tx) =>
    tx
      .select({ role: staffMembers.role })
      .from(staffMembers)
      .where(eq(staffMembers.userId, userId)),
  )
  return row && isStaffRole(row.role) ? row.role : null
}

export type StaffMember = {
  userId: string
  name: string
  email: string
  role: StaffRole
  grantedBy: string
  grantedAt: string
}

/** Every staff member with their email (the CLI's list; the portal never shows emails). */
export async function listStaff(db: Database): Promise<StaffMember[]> {
  const rows = await withOpsPortal(db, (tx) =>
    tx
      .select({
        userId: staffMembers.userId,
        name: users.name,
        email: users.email,
        role: staffMembers.role,
        grantedBy: staffMembers.grantedBy,
        grantedAt: staffMembers.grantedAt,
      })
      .from(staffMembers)
      .innerJoin(users, eq(users.id, staffMembers.userId))
      .orderBy(asc(users.email)),
  )
  return rows.map((r) => ({
    ...r,
    role: isStaffRole(r.role) ? r.role : 'viewer',
    grantedAt: r.grantedAt.toISOString(),
  }))
}

async function userIdByEmail(db: Database, email: string): Promise<string> {
  const e = email.trim().toLowerCase()
  const [u] = await withOpsPortal(db, (tx) =>
    tx
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${e}`),
  )
  if (!u) throw new OpsPortalError('staff_user_not_found')
  return u.id
}

/** Grants or changes a role. The user must have signed in once (a users row). Audited. */
export async function grantStaff(
  db: Database,
  actor: OpsActor & { kind: 'cli' },
  input: { email: string; role: StaffRole },
): Promise<{ userId: string; role: StaffRole; previous: StaffRole | null }> {
  if (!isStaffRole(input.role)) throw new OpsPortalError('forbidden')
  const userId = await userIdByEmail(db, input.email)
  return withOpsPortal(db, async (tx) => {
    const [before] = await tx
      .select({ role: staffMembers.role })
      .from(staffMembers)
      .where(eq(staffMembers.userId, userId))
      .for('update')
    await tx
      .insert(staffMembers)
      .values({ userId, role: input.role, grantedBy: `cli:${actor.name}` })
      .onConflictDoUpdate({
        target: staffMembers.userId,
        set: { role: input.role, grantedBy: `cli:${actor.name}`, updatedAt: sql`now()` },
      })
    await audit(tx, actor, {
      action: 'staff_granted',
      targetType: 'staff_member',
      targetId: userId,
      before: before ? { role: before.role } : null,
      after: { role: input.role },
    })
    return {
      userId,
      role: input.role,
      previous: before && isStaffRole(before.role) ? before.role : null,
    }
  })
}

/** Removes a user's staff role. False when they had none. Audited. */
export async function revokeStaff(
  db: Database,
  actor: OpsActor & { kind: 'cli' },
  input: { email: string },
): Promise<boolean> {
  const userId = await userIdByEmail(db, input.email)
  return withOpsPortal(db, async (tx) => {
    const [gone] = await tx
      .delete(staffMembers)
      .where(eq(staffMembers.userId, userId))
      .returning({ role: staffMembers.role })
    if (!gone) return false
    await audit(tx, actor, {
      action: 'staff_revoked',
      targetType: 'staff_member',
      targetId: userId,
      before: { role: gone.role },
      after: null,
    })
    return true
  })
}
