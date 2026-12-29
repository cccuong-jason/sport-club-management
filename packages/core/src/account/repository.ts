import { randomUUID } from 'node:crypto'
import { LIVE_PLACE_STATES } from '@scm/contract'
import { and, asc, eq, gt, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'
import { gameEvents, gamePlaces, games } from '../db/games-schema'
import { matchRosterEntries, playerProfiles } from '../db/player-card-schema'
import {
  accountDeletions,
  clubMembers,
  clubs,
  matchPayments,
  paymentRecords,
  users,
} from '../db/schema'
import { matchPosts } from '../db/schema-matches'
import { venueClaims } from '../db/venue-verification-schema'
import type { UserContext } from '../domain/context'
import { IdentityConflictError } from '../domain/identity'
import { lockGame, moveCounters, moveUpWaitlist } from '../games/repository/games'
import { isUniqueViolation } from '../matches/repository/tx'
import { deletePlayerProfileInTx } from '../player-card/repository/privacy'
import { newInviteCode } from '../repositories/invite-code'
import { assertId, notFound } from '../repositories/guards'
import { deleteUserInTx } from '../venue-verification/repository/user-deletion'
import { AccountDeletionBlockedError, type AccountDeletionPreview } from './domain'

/*
 * A person's account over all they own (ADR 0069). Every function takes the acting user and nothing about
 * others. A deletion crosses clubs, games and venues, so its one transaction changes roles as it goes:
 * each step runs as the role that may do exactly that, and what it touches is filtered by the person.
 */

type Role = 'scm_app' | 'scm_game_system' | 'scm_player_stats' | 'scm_venue_writer'

async function become(tx: Tx, role: Role, who: { userId?: string; clubId?: string } = {}) {
  await tx.execute(sql.raw(`set local role ${role}`))
  await tx.execute(
    sql`select set_config('app.user_id', ${who.userId ?? ''}, true), set_config('app.club_id', ${who.clubId ?? ''}, true), set_config('app.share_token', '', true), set_config('app.card_slug', '', true)`,
  )
}
const asLogin = (tx: Tx) => tx.execute(sql`reset role`)

/** Matches that another club may still count on. */
const LIVE_MATCH = ['open', 'pending_deposit', 'confirmed'] as const
const KEPT_PLACES = [...LIVE_PLACE_STATES, 'no_show'] as const

/**
 * Looks at everything the person owns. With `lock`, what decides whether they may go is held until the end of the
 * transaction: two last admins who leave at the same moment do not both see the other.
 */
async function inspect(
  tx: Tx,
  userId: string,
  now: Date,
  lock: boolean,
): Promise<AccountDeletionPreview> {
  const out: AccountDeletionPreview = {
    blockers: [],
    closingClubs: [],
    upcomingPlaces: 0,
    pastHostedGames: 0,
    owed: 0,
    venueClaims: 0,
  }
  await become(tx, 'scm_app', { userId })
  const mine = await tx
    .select({
      clubId: clubMembers.clubId,
      clubName: clubs.name,
      role: clubMembers.role,
      status: clubMembers.status,
    })
    .from(clubMembers)
    .innerJoin(clubs, eq(clubs.id, clubMembers.clubId))
    .where(eq(clubMembers.userId, userId))
    .orderBy(asc(clubMembers.clubId))

  for (const { clubId, clubName, role, status } of mine) {
    if (status === 'pending_approval') continue
    await become(tx, 'scm_app', { userId, clubId })
    for (const table of [paymentRecords, matchPayments]) {
      const open =
        table === paymentRecords
          ? eq(paymentRecords.status, 'unpaid')
          : inArray(matchPayments.status, ['pending', 'overdue'])
      const [row] = await tx
        .select({ sum: sql<string>`coalesce(sum(${table.amount}), 0)` })
        .from(table)
        .where(and(eq(table.clubId, clubId), eq(table.userId, userId), open))
      out.owed += Number(row!.sum)
    }
    const members = tx
      .select({ userId: clubMembers.userId, role: clubMembers.role, status: clubMembers.status })
      .from(clubMembers)
      .where(
        and(eq(clubMembers.clubId, clubId), inArray(clubMembers.status, ['active', 'leaving'])),
      )
      .orderBy(asc(clubMembers.id))
    const others = (lock ? await members.for('update') : await members).filter(
      (m) => m.userId !== userId,
    )
    if (others.length === 0) {
      const [match] = await tx
        .select({ startsAt: matchPosts.startsAt })
        .from(matchPosts)
        .where(
          and(
            or(eq(matchPosts.clubId, clubId), eq(matchPosts.guestClubId, clubId)),
            inArray(matchPosts.status, [...LIVE_MATCH]),
            gt(matchPosts.startsAt, now),
          ),
        )
        .orderBy(asc(matchPosts.startsAt))
        .limit(1)
      if (match) out.blockers.push({ kind: 'club_match', clubId, clubName, ...match })
      else out.closingClubs.push({ clubId, clubName })
    } else if (role === 'admin' && !others.some((m) => m.role === 'admin' && m.status === 'active'))
      out.blockers.push({ kind: 'only_admin', clubId, clubName })
  }

  await become(tx, 'scm_game_system')
  const hosted = await tx
    .select({
      gameId: games.id,
      venueName: games.venueName,
      startsAt: games.startsAt,
      endsAt: games.endsAt,
      status: games.status,
    })
    .from(games)
    .where(eq(games.organiserId, userId))
    .orderBy(asc(games.startsAt), asc(games.id))
  for (const { gameId, venueName, startsAt, endsAt, status } of hosted) {
    const live = (status === 'open' || status === 'locked') && endsAt > now
    if (live) out.blockers.push({ kind: 'hosted_game', gameId, venueName, startsAt })
    else out.pastHostedGames += 1
  }
  out.upcomingPlaces = (await upcomingPlaces(tx, userId, now)).length

  await become(tx, 'scm_venue_writer')
  const claims = await tx
    .select({ id: venueClaims.id })
    .from(venueClaims)
    .where(and(eq(venueClaims.userId, userId), eq(venueClaims.status, 'verified')))
  out.venueClaims = claims.length
  await asLogin(tx)
  return out
}

/** Live places in games of others that have not started. As scm_game_system. */
const upcomingPlaces = (tx: Tx, userId: string, now: Date) =>
  tx
    .select({ gameId: gamePlaces.gameId })
    .from(gamePlaces)
    .innerJoin(games, eq(games.id, gamePlaces.gameId))
    .where(
      and(
        eq(gamePlaces.userId, userId),
        inArray(gamePlaces.state, [...LIVE_PLACE_STATES]),
        ne(games.organiserId, userId),
        inArray(games.status, ['open', 'locked']),
        gt(games.startsAt, now),
      ),
    )
    .orderBy(asc(gamePlaces.gameId))

/** What deleting the caller's account would do, and what stands in its way. */
export async function getAccountDeletionPreview(
  db: Database,
  user: UserContext,
  now: Date = new Date(),
): Promise<AccountDeletionPreview> {
  const id = assertId(user.userId, 'User')
  return db.transaction((tx) => inspect(tx, id, now, false))
}

/** Locks every game the person is or was part of, in one order for everybody. */
async function lockGames(tx: Tx, userId: string): Promise<string[]> {
  await become(tx, 'scm_game_system')
  const rows = await tx
    .select({ id: games.id })
    .from(games)
    .where(or(eq(games.organiserId, userId), sql`${userId}::uuid = any(${games.memberIds})`))
    .orderBy(asc(games.id))
    .for('update')
  return rows.map((r) => r.id)
}

/** Gives up the places in games to come, so the next in line moves up. */
async function leaveGames(tx: Tx, userId: string, now: Date) {
  await become(tx, 'scm_game_system')
  for (const { gameId } of await upcomingPlaces(tx, userId, now)) {
    const g = await lockGame(tx, gameId)
    const [place] = await tx
      .select()
      .from(gamePlaces)
      .where(
        and(
          eq(gamePlaces.gameId, gameId),
          eq(gamePlaces.userId, userId),
          inArray(gamePlaces.state, [...LIVE_PLACE_STATES]),
        ),
      )
      .for('update')
    // Swept or removed since the list was read.
    if (!g || !place || (g.status !== 'open' && g.status !== 'locked')) continue
    await tx
      .update(gamePlaces)
      .set({ state: 'left', endedAt: now, offerExpiresAt: null })
      .where(eq(gamePlaces.id, place.id))
    await moveCounters(tx, g, place.slot, place.state, 'left')
    // The others see that a place became free, and not whose it was.
    await tx.insert(gameEvents).values({
      gameId,
      organiserId: g.organiserId,
      placeId: place.id,
      kind: 'left',
      actor: 'player',
      actorUserId: null,
      playerName: null,
      at: now,
    })
    await moveUpWaitlist(tx, g, now, { kind: 'system', userId: null })
  }
}

/**
 * Games that are over stay for everybody who was there. The person's part in them goes to a stand-in: a row of
 * its own with no name, no address and no way to sign in.
 */
async function leaveHistoryNameless(tx: Tx, userId: string, ids: string[]) {
  if (ids.length === 0) return
  const standIn = randomUUID()
  await asLogin(tx)
  await tx.insert(users).values({
    id: standIn,
    // Set, so that no sign-in is ever linked to this row.
    clerkId: `deleted:${standIn}`,
    email: `${standIn}@deleted.invalid`,
    name: '',
  })
  await become(tx, 'scm_game_system')
  const places = await tx
    .select({ id: gamePlaces.id })
    .from(gamePlaces)
    .where(eq(gamePlaces.userId, userId))
  if (places.length > 0)
    await tx
      .update(gameEvents)
      .set({ playerName: null })
      .where(
        inArray(
          gameEvents.placeId,
          places.map((p) => p.id),
        ),
      )
  await tx
    .update(gamePlaces)
    .set({ userId: standIn, displayName: '' })
    .where(and(eq(gamePlaces.userId, userId), inArray(gamePlaces.state, [...KEPT_PLACES])))
  // Nobody is left to receive what is still unpaid.
  await tx
    .update(gamePlaces)
    .set({ amountDue: 0 })
    .where(and(eq(gamePlaces.organiserId, userId), isNull(gamePlaces.paidAt)))
  await tx.execute(sql`select set_config('app.forget_user', ${userId}, true)`)
  await tx
    .update(games)
    .set({
      organiserId: standIn,
      organiserName: '',
      note: null,
      cancelNote: null,
      payeeBankBin: sql`case when ${games.payeeBankBin} is null then null else '' end`,
      payeeAccountNumber: sql`case when ${games.payeeAccountNumber} is null then null else '' end`,
      payeeAccountName: sql`case when ${games.payeeAccountName} is null then null else '' end`,
    })
    .where(eq(games.organiserId, userId))
  await tx.execute(sql`select set_config('app.forget_user', '', true)`)
  await tx
    .update(games)
    .set({ memberIds: sql`array_replace(${games.memberIds}, ${userId}::uuid, ${standIn}::uuid)` })
    .where(inArray(games.id, ids))
}

/** Clubs nobody else is in: not found any more, and the old invite opens nothing. */
async function closeClubs(tx: Tx, userId: string, closing: { clubId: string }[]) {
  for (const { clubId } of closing) {
    await become(tx, 'scm_app', { userId, clubId })
    await tx
      .update(clubs)
      .set({ isPublic: false, inviteCode: newInviteCode() })
      .where(eq(clubs.id, clubId))
    // Requests nobody could answer.
    await tx
      .delete(clubMembers)
      .where(and(eq(clubMembers.clubId, clubId), ne(clubMembers.userId, userId)))
  }
}

async function forgetPlayer(tx: Tx, user: UserContext, now: Date) {
  await become(tx, 'scm_player_stats')
  const [card] = await tx
    .select({ userId: playerProfiles.userId })
    .from(playerProfiles)
    .where(eq(playerProfiles.userId, user.userId))
  if (card) return deletePlayerProfileInTx(tx, user, now)
  await tx
    .update(matchRosterEntries)
    .set({ userId: null, displayName: null })
    .where(eq(matchRosterEntries.userId, user.userId))
}

/**
 * Deletes the caller's account here, in one transaction: all of it or nothing. Refused while something depends on
 * it (`AccountDeletionBlockedError`). What is left to do outside this database (the photo, the
 * Clerk user) is noted in the same transaction, so it can be tried again until it is done.
 */
export async function deleteOwnAccount(
  db: Database,
  user: UserContext,
  now: Date = new Date(),
): Promise<void> {
  const id = assertId(user.userId, 'User')
  await db.transaction(async (tx) => {
    // Held to the end: nothing new can refer to this person meanwhile.
    const [me] = await tx
      .select({ clerkId: users.clerkId, photoKey: users.photoKey })
      .from(users)
      .where(eq(users.id, id))
      .for('update')
    if (!me) throw notFound('User')
    const found = await inspect(tx, id, now, true)
    if (found.blockers.length > 0) throw new AccountDeletionBlockedError()
    const gameIds = await lockGames(tx, id)
    await leaveGames(tx, id, now)
    await leaveHistoryNameless(tx, id, gameIds)
    await closeClubs(tx, id, found.closingClubs)
    await forgetPlayer(tx, { userId: id }, now)
    await asLogin(tx)
    if (me.clerkId)
      await tx
        .insert(accountDeletions)
        .values({ clerkId: me.clerkId, photoKey: me.photoKey, deletedAt: now })
        .onConflictDoUpdate({
          target: accountDeletions.clerkId,
          set: { photoKey: me.photoKey, deletedAt: now, finishedAt: null },
        })
    await deleteUserInTx(tx, { kind: 'user', id }, id, { now })
    await asLogin(tx)
  })
}

/** What is left to do for a deleted account; null when this Clerk user has not deleted one. */
export async function getAccountDeletion(
  db: Database,
  clerkId: string,
): Promise<{ photoKey: string | null; finished: boolean } | null> {
  const [row] = await db
    .select()
    .from(accountDeletions)
    .where(eq(accountDeletions.clerkId, clerkId))
  return row ? { photoKey: row.photoKey, finished: row.finishedAt !== null } : null
}

/** The photo is gone from storage. */
export async function markPhotoDeleted(db: Database, clerkId: string): Promise<void> {
  await db
    .update(accountDeletions)
    .set({ photoKey: null })
    .where(eq(accountDeletions.clerkId, clerkId))
}

/** Sessions of a deleted Clerk user end within minutes; a day later nothing needs the note. */
const NOTE_LIFE_MS = 24 * 3_600_000

/** The Clerk user is gone. Also forgets the notes of deletions finished before yesterday. */
export async function finishAccountDeletion(
  db: Database,
  clerkId: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(accountDeletions)
    .set({ finishedAt: now })
    .where(eq(accountDeletions.clerkId, clerkId))
  await db
    .delete(accountDeletions)
    .where(lt(accountDeletions.finishedAt, new Date(now.getTime() - NOTE_LIFE_MS)))
}

/** Whether the address belongs to somebody else here. For the person's own, verified address. */
export async function isEmailTaken(
  db: Database,
  user: UserContext,
  email: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email.trim().toLowerCase()), ne(users.id, user.userId)))
  return row !== undefined
}

/**
 * Takes over the address the identity provider has for this Clerk user: verified there, and read by the server.
 * Returns whether it changed.
 */
export async function syncUserEmail(
  db: Database,
  identity: { clerkId: string; email: string },
): Promise<boolean> {
  const email = identity.email.trim().toLowerCase()
  try {
    const rows = await db
      .update(users)
      .set({ email })
      .where(and(eq(users.clerkId, identity.clerkId), ne(users.email, email)))
      .returning({ id: users.id })
    return rows.length > 0
  } catch (e) {
    if (isUniqueViolation(e)) throw new IdentityConflictError()
    throw e
  }
}

/** The Clerk user whose account has this address here. */
export async function getEmailHolder(db: Database, email: string): Promise<string | null> {
  const [row] = await db
    .select({ clerkId: users.clerkId })
    .from(users)
    .where(eq(users.email, email.trim().toLowerCase()))
  return row?.clerkId ?? null
}
