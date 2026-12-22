import { sql } from 'drizzle-orm'
import { withClub, type Database, type Tx } from '../../db/client'
import type { ClubContext } from '../../domain/context'

/** withClub, plus the share token that makes an open post visible to its holder. */
export function withMatchClub<T>(
  db: Database,
  ctx: ClubContext,
  fn: (tx: Tx) => PromiseLike<T>,
  shareToken?: string,
): Promise<T> {
  return withClub(db, ctx, async (tx) => {
    if (shareToken) await tx.execute(sql`select set_config('app.share_token', ${shareToken}, true)`)
    return fn(tx)
  })
}

/**
 * A club's context without a user: webhooks from that club's payment provider,
 * after the provider key is checked. Same RLS as any member of the club.
 */
export function withClubSystem<T>(
  db: Database,
  clubId: string,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', ${clubId}, true), set_config('app.user_id', '', true)`,
    )
    return fn(tx)
  })
}

/**
 * Reads across clubs as scm_match_system: ids, statuses and deadline columns only (column
 * grants). For the deadline sweeper's scan and the operator's dispute queue; every change
 * then runs in a club's context (withClubSystem).
 */
export function withMatchSystem<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_match_system`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true)`,
    )
    return fn(tx)
  })
}

/**
 * Runs one read inside a club's transaction as scm_match_counts, then returns to scm_app. That
 * role sees members and answers of the two clubs of the acting club's own matches (RLS on
 * app.club_id), and nothing else; callers take counts or a yes/no from it, never a list of the
 * other club's people (ADR 0056). An error aborts the transaction, and the role with it.
 */
export async function asMatchCounts<T>(tx: Tx, read: () => PromiseLike<T>): Promise<T> {
  await tx.execute(sql`set local role scm_match_counts`)
  const result = await read()
  await tx.execute(sql`set local role scm_app`)
  return result
}

/** No club, no user: only an open post whose share token is presented is visible. */
export function withShareToken<T>(
  db: Database,
  shareToken: string,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.share_token', ${shareToken}, true)`,
    )
    return fn(tx)
  })
}

/**
 * A unique violation, optionally of one named constraint (drizzle wraps the driver error).
 * PGlite and node-postgres name the constraint `constraint`, postgres.js `constraint_name`.
 */
export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  for (
    let cur: unknown = e;
    cur && typeof cur === 'object';
    cur = (cur as { cause?: unknown }).cause
  ) {
    const err = cur as { code?: unknown; constraint?: unknown; constraint_name?: unknown }
    if (err.code === '23505') {
      return (
        constraint === undefined ||
        err.constraint === constraint ||
        err.constraint_name === constraint
      )
    }
  }
  return false
}
