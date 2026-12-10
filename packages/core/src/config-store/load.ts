import { desc, eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { configVersions } from '../db/ops-portal-schema'
import { isPlainObject, type JsonObject } from './domain/json'

/** The latest stored version of a module, read as scm_app (every service may read config). */
export async function loadLatestConfig(
  db: Database,
  id: string,
): Promise<{ version: number; overrides: JsonObject } | null> {
  const [row] = await db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_app`)
    return tx
      .select({ version: configVersions.version, overrides: configVersions.overrides })
      .from(configVersions)
      .where(eq(configVersions.module, id))
      .orderBy(desc(configVersions.version))
      .limit(1)
  })
  if (!row) return null
  return {
    version: row.version,
    overrides: (isPlainObject(row.overrides) ? row.overrides : {}) as JsonObject,
  }
}
