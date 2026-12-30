import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../db/client'
import { playerSportPositions } from '../db/player-sports-schema'
import { clubMembers, clubs, users } from '../db/schema'
import { DomainError, type ClubContext } from '../domain/context'
import type { MembershipRole, MembershipStatus } from '../domain/members'
import { assertId, notFound, requireAdmin } from './guards'

export type Member = {
  userId: string
  name: string
  /** Free text from before positions were kept by sport (ADR 0070). */
  position: string | null
  /** Position codes for the club's sport, once the player shared them. */
  sportPositions: { sport: string; positions: string[] } | null
  photoKey: string | null
  role: MembershipRole
  status: MembershipStatus
  joinedAt: Date
}

/** Contact details are only for the member themselves and club admins. */
export type MemberDetail = Member & {
  email: string | null
  phoneNumber: string | null
}

const memberColumns = {
  userId: clubMembers.userId,
  name: users.name,
  position: users.position,
  sportPositions: { sport: playerSportPositions.sport, positions: playerSportPositions.positions },
  photoKey: users.photoKey,
  role: clubMembers.role,
  status: clubMembers.status,
  joinedAt: clubMembers.createdAt,
}

/** The shared position for the club's own sport; row security keeps to the same. */
const forClubSport = (clubId: string) =>
  and(
    eq(playerSportPositions.userId, clubMembers.userId),
    eq(playerSportPositions.shared, true),
    sql`${playerSportPositions.sport} = (select ${clubs.sport}::text from ${clubs} where ${clubs.id} = ${clubId})`,
  )

export async function listMembers(
  db: Database,
  ctx: ClubContext,
  opts: { statuses?: MembershipStatus[] } = {},
): Promise<Member[]> {
  return withClub(db, ctx, (tx) =>
    tx
      .select(memberColumns)
      .from(clubMembers)
      .innerJoin(users, eq(users.id, clubMembers.userId))
      .leftJoin(playerSportPositions, forClubSport(ctx.clubId))
      .where(
        and(
          eq(clubMembers.clubId, ctx.clubId),
          opts.statuses?.length ? inArray(clubMembers.status, opts.statuses) : undefined,
        ),
      )
      .orderBy(asc(users.name)),
  )
}

/** Active member ids of the context club. Used inside other repositories' transactions. */
export async function activeMemberIds(tx: Tx, clubId: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: clubMembers.userId })
    .from(clubMembers)
    .where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.status, 'active')))
  return rows.map((r) => r.userId)
}

/** Throws not_found unless every id is an active member of the club. */
export async function assertActiveMembers(tx: Tx, clubId: string, userIds: string[]) {
  const unique = [...new Set(userIds)]
  if (unique.length === 0) return
  const [row] = await tx
    .select({ n: count() })
    .from(clubMembers)
    .where(
      and(
        eq(clubMembers.clubId, clubId),
        eq(clubMembers.status, 'active'),
        inArray(clubMembers.userId, unique),
      ),
    )
  if ((row?.n ?? 0) !== unique.length) throw notFound('Member')
}

export async function getMember(
  db: Database,
  ctx: ClubContext,
  userId: string,
): Promise<MemberDetail> {
  const id = assertId(userId, 'Member')
  return withClub(db, ctx, async (tx) => {
    const [row] = await tx
      .select({ ...memberColumns, email: users.email, phoneNumber: users.phoneNumber })
      .from(clubMembers)
      .innerJoin(users, eq(users.id, clubMembers.userId))
      .leftJoin(playerSportPositions, forClubSport(ctx.clubId))
      .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.userId, id)))
    if (!row) throw notFound('Member')
    const canSeeContact = ctx.role === 'admin' || ctx.userId === id
    return canSeeContact ? row : { ...row, email: null, phoneNumber: null }
  })
}

/** Adds someone by email as an active member. Creates the person if they have never signed in. */
export async function addMemberByEmail(
  db: Database,
  ctx: ClubContext,
  input: { name: string; email: string; position?: string | null },
): Promise<{ userId: string }> {
  requireAdmin(ctx)
  const email = input.email.trim().toLowerCase()
  const name = input.name.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 1) {
    throw new DomainError('validation_failed', 'Name and a valid email are required')
  }
  return withClub(db, ctx, async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({ email, name, position: input.position?.trim() || null })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id })
    const userId =
      created?.id ??
      (await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .then((r) => r[0]?.id))
    if (!userId) throw notFound('User')
    const [inserted] = await tx
      .insert(clubMembers)
      .values({ clubId: ctx.clubId, userId, role: 'member', status: 'active' })
      .onConflictDoNothing()
      .returning({ id: clubMembers.id })
    if (!inserted) throw new DomainError('conflict', 'Already a member of this club')
    return { userId }
  })
}

/** Admin edits a member's display fields. Only for members of this club; email is Clerk's. */
export async function updateMemberProfile(
  db: Database,
  ctx: ClubContext,
  userId: string,
  patch: { name?: string; position?: string | null },
) {
  requireAdmin(ctx)
  const id = assertId(userId, 'Member')
  await withClub(db, ctx, async (tx) => {
    const [m] = await tx
      .select({ id: clubMembers.id })
      .from(clubMembers)
      .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.userId, id)))
    if (!m) throw notFound('Member')
    const name = patch.name?.trim()
    const set = {
      ...(name ? { name } : {}),
      ...(patch.position !== undefined ? { position: patch.position?.trim() || null } : {}),
    }
    // An update without values is an error in drizzle; here it means nothing changed.
    if (Object.keys(set).length > 0) await tx.update(users).set(set).where(eq(users.id, id))
  })
}

/** Locks the club's active admins: of two who act on each other at once, one waits and sees the result. */
async function otherActiveAdmins(tx: Tx, clubId: string, exceptUserId: string) {
  const rows = await tx
    .select({ userId: clubMembers.userId })
    .from(clubMembers)
    .where(
      and(
        eq(clubMembers.clubId, clubId),
        eq(clubMembers.role, 'admin'),
        eq(clubMembers.status, 'active'),
      ),
    )
    .orderBy(asc(clubMembers.id))
    .for('update')
  return rows.filter((r) => r.userId !== exceptUserId).length
}

/** The member is in this club and, unless they stay an active admin, somebody else is one. */
async function assertMayChange(
  tx: Tx,
  ctx: ClubContext,
  userId: string,
  opts: { keepsAdmin: boolean },
) {
  const [current] = await tx
    .select({ role: clubMembers.role, status: clubMembers.status })
    .from(clubMembers)
    .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.userId, userId)))
  if (!current) throw notFound('Member')
  const isActiveAdmin = current.role === 'admin' && current.status === 'active'
  if (
    isActiveAdmin &&
    !opts.keepsAdmin &&
    (await otherActiveAdmins(tx, ctx.clubId, userId)) === 0
  ) {
    throw new DomainError('conflict', 'A club needs at least one active admin')
  }
}

async function updateMembership(
  tx: Tx,
  ctx: ClubContext,
  userId: string,
  set: Partial<typeof clubMembers.$inferInsert>,
  opts: { keepsAdmin: boolean },
) {
  await assertMayChange(tx, ctx, userId, opts)
  await tx
    .update(clubMembers)
    .set(set)
    .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.userId, userId)))
}

export async function setMemberRole(
  db: Database,
  ctx: ClubContext,
  userId: string,
  role: MembershipRole,
) {
  requireAdmin(ctx)
  const id = assertId(userId, 'Member')
  await withClub(db, ctx, (tx) =>
    updateMembership(tx, ctx, id, { role }, { keepsAdmin: role === 'admin' }),
  )
}

export async function setMemberStatus(
  db: Database,
  ctx: ClubContext,
  userId: string,
  status: Exclude<MembershipStatus, 'leaving'>,
) {
  requireAdmin(ctx)
  const id = assertId(userId, 'Member')
  await withClub(db, ctx, (tx) =>
    updateMembership(
      tx,
      ctx,
      id,
      { status, leaveRequestedAt: null },
      { keepsAdmin: status === 'active' },
    ),
  )
}

/**
 * Ends a membership at once. Like an approved leave request it takes the membership and the role with it and
 * nothing else: dues, payments, answers, attendance and votes stay, with the person's name.
 */
export async function removeMember(db: Database, ctx: ClubContext, userId: string) {
  requireAdmin(ctx)
  const id = assertId(userId, 'Member')
  await withClub(db, ctx, async (tx) => {
    await assertMayChange(tx, ctx, id, { keepsAdmin: false })
    await tx
      .delete(clubMembers)
      .where(and(eq(clubMembers.clubId, ctx.clubId), eq(clubMembers.userId, id)))
  })
}

/** The acting member asks to leave. Released by an admin or automatically after 7 days. */
export async function requestLeave(db: Database, ctx: ClubContext) {
  await withClub(db, ctx, (tx) =>
    updateMembership(
      tx,
      ctx,
      ctx.userId,
      { status: 'leaving', leaveRequestedAt: new Date() },
      { keepsAdmin: false },
    ),
  )
}

export async function approveLeave(db: Database, ctx: ClubContext, userId: string) {
  requireAdmin(ctx)
  const id = assertId(userId, 'Member')
  await withClub(db, ctx, async (tx) => {
    const deleted = await tx
      .delete(clubMembers)
      .where(
        and(
          eq(clubMembers.clubId, ctx.clubId),
          eq(clubMembers.userId, id),
          eq(clubMembers.status, 'leaving'),
        ),
      )
      .returning({ id: clubMembers.id })
    if (deleted.length === 0) throw notFound('Leave request')
  })
}
