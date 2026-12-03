import { sql } from 'drizzle-orm'
import type { ExtractTablesWithRelations } from 'drizzle-orm'
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core'
import type { ClubContext, UserContext } from '../domain/context'
import * as schema from './schema'

export { schema }
export type Schema = typeof schema
export type Database = PgDatabase<PgQueryResultHKT, Schema>
export type Tx = PgTransaction<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>

/**
 * Runs fn in a transaction as the RLS-restricted role with app.club_id and
 * app.user_id set, so Postgres itself refuses rows of other clubs. Nested calls
 * (passing a Tx) become savepoints and re-apply the same settings.
 *
 * Only call this with a context from resolveClubContext(): setting app.club_id
 * is what grants access to that club's rows.
 */
export async function withClub<T>(
  db: Database,
  ctx: ClubContext,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', ${ctx.clubId}, true), set_config('app.user_id', ${ctx.userId}, true)`,
    )
    return fn(tx)
  })
}

/** Like withClub, but with no club selected: the user sees only their own memberships and public clubs. */
export async function withUser<T>(
  db: Database,
  ctx: UserContext,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', ${ctx.userId}, true)`,
    )
    return fn(tx)
  })
}

/**
 * Switches the current transaction to another club. Used only when a club is
 * created (its id is generated before the insert).
 */
export async function enterClub(tx: Tx, clubId: string) {
  await tx.execute(sql`select set_config('app.club_id', ${clubId}, true)`)
}
