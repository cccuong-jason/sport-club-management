import { randomBytes, randomUUID } from 'node:crypto'
import { and, asc, eq, ilike, lt } from 'drizzle-orm'
import { enterClub, withClub, withUser, type Database } from '../db/client'
import { clubMembers, clubs } from '../db/schema'
import { DomainError, type ClubContext, type UserContext } from '../domain/context'
import {
  LEAVE_AUTO_RELEASE_DAYS,
  type MembershipRole,
  type MembershipStatus,
} from '../domain/members'
import { assertId, notFound, requireAdmin } from './guards'

export type Sport = (typeof clubs.$inferSelect)['sport']

export type MembershipSummary = {
  clubId: string
  clubName: string
  sport: Sport
  role: MembershipRole
  status: MembershipStatus
}

export type ClubSummary = {
  id: string
  name: string
  sport: Sport
  description: string | null
  logoKey: string | null
}

export type ClubDetail = ClubSummary & { isPublic: boolean; inviteCode: string | null }

const summaryColumns = {
  id: clubs.id,
  name: clubs.name,
  sport: clubs.sport,
  description: clubs.description,
  logoKey: clubs.logoKey,
}

/** Short, unambiguous, cryptographically random invite code. */
function newInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('')
}

async function memberships(db: Database, user: UserContext): Promise<MembershipSummary[]> {
  return withUser(db, user, (tx) =>
    tx
      .select({
        clubId: clubMembers.clubId,
        clubName: clubs.name,
        sport: clubs.sport,
        role: clubMembers.role,
        status: clubMembers.status,
        leaveRequestedAt: clubMembers.leaveRequestedAt,
      })
      .from(clubMembers)
      .innerJoin(clubs, eq(clubs.id, clubMembers.clubId))
      .where(eq(clubMembers.userId, user.userId))
      .orderBy(asc(clubMembers.createdAt)),
  ).then(async (rows) => {
    const cutoff = new Date(Date.now() - LEAVE_AUTO_RELEASE_DAYS * 86_400_000)
    const expired = rows.filter(
      (r) => r.status === 'leaving' && r.leaveRequestedAt && r.leaveRequestedAt < cutoff,
    )
    for (const r of expired) {
      await withClub(db, { clubId: r.clubId, userId: user.userId, role: 'member' }, (tx) =>
        tx
          .delete(clubMembers)
          .where(
            and(
              eq(clubMembers.clubId, r.clubId),
              eq(clubMembers.userId, user.userId),
              eq(clubMembers.status, 'leaving'),
              lt(clubMembers.leaveRequestedAt, cutoff),
            ),
          ),
      )
    }
    return rows.filter((r) => !expired.includes(r)).map(({ leaveRequestedAt: _l, ...m }) => m)
  })
}

/**
 * The auth gate for every club screen and endpoint. Lists the user's
 * memberships (releasing expired leave requests) and picks the active club:
 * the preferred one if the user is an active member there, else the first
 * active membership. ctx is null when the user has no active membership.
 */
export async function resolveClubContext(
  db: Database,
  user: UserContext,
  preferredClubId?: string | null,
): Promise<{ ctx: ClubContext | null; memberships: MembershipSummary[] }> {
  const list = await memberships(db, user)
  const active = list.filter((m) => m.status === 'active')
  const chosen = active.find((m) => m.clubId === preferredClubId) ?? active[0]
  return {
    ctx: chosen ? { clubId: chosen.clubId, userId: user.userId, role: chosen.role } : null,
    memberships: list,
  }
}

async function assertOneClubPerSport(db: Database, user: UserContext, sport: Sport) {
  const list = await memberships(db, user)
  const clash = list.find(
    (m) => m.sport === sport && (m.status === 'active' || m.status === 'pending_approval'),
  )
  if (clash) {
    throw new DomainError('conflict', `Already in a ${sport} club (${clash.clubName})`)
  }
}

export async function createClub(
  db: Database,
  user: UserContext,
  input: { name: string; sport: Sport; description?: string | null; isPublic?: boolean },
): Promise<{ clubId: string }> {
  const name = input.name.trim()
  if (name.length < 2) throw new DomainError('validation_failed', 'Club name is too short')
  await assertOneClubPerSport(db, user, input.sport)
  const clubId = randomUUID()
  await withUser(db, user, async (tx) => {
    await enterClub(tx, clubId)
    await tx.insert(clubs).values({
      id: clubId,
      name,
      sport: input.sport,
      description: input.description?.trim() || null,
      isPublic: input.isPublic ?? true,
      inviteCode: newInviteCode(),
      createdBy: user.userId,
    })
    await tx
      .insert(clubMembers)
      .values({ clubId, userId: user.userId, role: 'admin', status: 'active' })
  })
  return { clubId }
}

export async function searchPublicClubs(
  db: Database,
  user: UserContext,
  input: { query?: string; sport?: Sport; limit?: number },
): Promise<ClubSummary[]> {
  const q = input.query?.trim()
  return withUser(db, user, (tx) =>
    tx
      .select(summaryColumns)
      .from(clubs)
      .where(
        and(
          eq(clubs.isPublic, true),
          q ? ilike(clubs.name, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : undefined,
          input.sport ? eq(clubs.sport, input.sport) : undefined,
        ),
      )
      .orderBy(asc(clubs.name))
      .limit(Math.min(input.limit ?? 20, 50)),
  )
}

/** Files a join request (pending approval) for a public club. */
export async function requestToJoin(db: Database, user: UserContext, clubId: string) {
  const id = assertId(clubId, 'Club')
  const club = await withUser(db, user, (tx) =>
    tx
      .select({ sport: clubs.sport, isPublic: clubs.isPublic })
      .from(clubs)
      .where(eq(clubs.id, id))
      .then((r) => r[0]),
  )
  if (!club || !club.isPublic) throw notFound('Club')
  await assertOneClubPerSport(db, user, club.sport)
  await withUser(db, user, (tx) =>
    tx
      .insert(clubMembers)
      .values({ clubId: id, userId: user.userId, role: 'member', status: 'pending_approval' })
      .onConflictDoNothing(),
  )
}

export async function getClub(db: Database, ctx: ClubContext): Promise<ClubDetail> {
  return withClub(db, ctx, async (tx) => {
    const [row] = await tx
      .select({ ...summaryColumns, isPublic: clubs.isPublic, inviteCode: clubs.inviteCode })
      .from(clubs)
      .where(eq(clubs.id, ctx.clubId))
    if (!row) throw notFound('Club')
    return { ...row, inviteCode: ctx.role === 'admin' ? row.inviteCode : null }
  })
}

export async function updateClub(
  db: Database,
  ctx: ClubContext,
  patch: {
    name?: string
    description?: string | null
    isPublic?: boolean
    logoKey?: string | null
  },
) {
  requireAdmin(ctx)
  await withClub(db, ctx, (tx) => tx.update(clubs).set(patch).where(eq(clubs.id, ctx.clubId)))
}
