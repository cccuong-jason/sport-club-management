import { SportInfo } from '@scm/contract'
import { asc, eq, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { sports } from '../../db/schema-matches'

/**
 * The active sports a game post can be for, in display order (ADR 0052). Reference data,
 * the same for every club and for anonymous readers.
 */
export async function listSports(db: Database): Promise<SportInfo[]> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    const rows = await tx
      .select()
      .from(sports)
      .where(eq(sports.active, true))
      .orderBy(asc(sports.sortOrder), asc(sports.id))
    // CHECKs keep the arrays inside the contract's enums; parse anyway, rows are data.
    return rows.map((r) =>
      SportInfo.parse({
        id: r.id,
        formats: r.formats,
        pitchTypes: r.pitchTypes,
        positions: r.positions,
      }),
    )
  })
}
