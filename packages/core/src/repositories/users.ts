import { eq, sql } from 'drizzle-orm'
import { withUser, type Database } from '../db/client'
import { users } from '../db/schema'
import { DomainError, type UserContext } from '../domain/context'
import { notFound } from './guards'

/** What other members may see about a person. No email, phone or birth date. */
export type PublicProfile = {
  id: string
  name: string
  position: string | null
  photoKey: string | null
}

/** The signed-in user's own profile. */
export type OwnProfile = PublicProfile & {
  email: string
  phoneNumber: string | null
  dateOfBirth: string | null
}

const ownColumns = {
  id: users.id,
  name: users.name,
  position: users.position,
  photoKey: users.photoKey,
  email: users.email,
  phoneNumber: users.phoneNumber,
  dateOfBirth: users.dateOfBirth,
}

/**
 * Finds or creates the user for a Clerk identity. Links a pre-created user
 * (added by an admin by email) on first sign-in. Runs before any club context
 * exists, so it uses the connection role; users is not a club-owned table.
 */
export async function upsertUserFromIdentity(
  db: Database,
  identity: { clerkId: string; email: string; name: string },
): Promise<{ id: string }> {
  const email = identity.email.trim().toLowerCase()
  return db.transaction(async (tx) => {
    const [byClerk] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.clerkId, identity.clerkId))
    if (byClerk) return byClerk
    const [row] = await tx
      .insert(users)
      .values({ clerkId: identity.clerkId, email, name: identity.name })
      .onConflictDoUpdate({
        target: users.email,
        set: { clerkId: identity.clerkId },
        setWhere: sql`${users.clerkId} is null`,
      })
      .returning({ id: users.id })
    if (row) return row
    // Email already linked to a different Clerk account: refuse rather than merge.
    throw new DomainError('conflict', 'This email is linked to another account')
  })
}

export async function getUserIdByClerkId(db: Database, clerkId: string): Promise<string | null> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.clerkId, clerkId))
  return row?.id ?? null
}

export async function getOwnProfile(db: Database, ctx: UserContext): Promise<OwnProfile> {
  return withUser(db, ctx, async (tx) => {
    const [row] = await tx.select(ownColumns).from(users).where(eq(users.id, ctx.userId))
    if (!row) throw notFound('User')
    return row
  })
}

export async function updateOwnProfile(
  db: Database,
  ctx: UserContext,
  patch: {
    name?: string
    position?: string | null
    phoneNumber?: string | null
    dateOfBirth?: string | null
    photoKey?: string | null
  },
): Promise<OwnProfile> {
  return withUser(db, ctx, async (tx) => {
    const [row] = await tx
      .update(users)
      .set(patch)
      .where(eq(users.id, ctx.userId))
      .returning(ownColumns)
    if (!row) throw notFound('User')
    return row
  })
}
