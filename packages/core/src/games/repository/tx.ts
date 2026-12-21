import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'

/*
 * Transactions of the games domain (ADR 0053). Games belong to people: player and organiser
 * actions run as scm_app with the caller's user id and, when the game is posted for a club,
 * that club; a share token makes an unlisted game visible to its holder.
 */

/** scm_app as one user, optionally in a club, optionally holding a share token. */
export function withGameUser<T>(
  db: Database,
  who: { userId: string; clubId?: string | null; shareToken?: string | null },
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', ${who.clubId ?? ''}, true), set_config('app.user_id', ${who.userId}, true), set_config('app.share_token', ${who.shareToken ?? ''}, true)`,
    )
    return fn(tx)
  })
}

/**
 * scm_game_system without a user: the game sweep and SePay webhooks of organiser accounts.
 * Sees every game; changes only what the calling code decides.
 */
export function withGameSystem<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_game_system`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', '', true), set_config('app.share_token', '', true)`,
    )
    return fn(tx)
  })
}
