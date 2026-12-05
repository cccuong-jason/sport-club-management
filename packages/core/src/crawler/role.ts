import { sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'

/** Runs fn in a transaction as scm_crawler (RLS-scoped to crawler tables only). */
export async function withCrawler<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_crawler`)
    return fn(tx)
  })
}
