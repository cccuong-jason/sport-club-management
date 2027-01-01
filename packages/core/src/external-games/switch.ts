import { createConfigReader, getConfigModule, publishConfig } from '../config-store'
import type { Database } from '../db/client'
import type { OpsActor } from '../ops-portal/domain/actor'

/** Whether the switch is on now: read from the store each time, and off whenever in doubt. */
export async function externalGamesEnabled(db: Database): Promise<boolean> {
  const r = await createConfigReader(db, { ttlMs: 0 }).read('external_games')
  return r.problem === null && r.value.enabled
}

/** Turns the switch (audited, like every publish). False when it already stood that way. */
export async function setExternalGamesEnabled(
  db: Database,
  actor: OpsActor,
  enabled: boolean,
): Promise<boolean> {
  const { version } = await getConfigModule(db, 'external_games', { historyLimit: 1 })
  try {
    await publishConfig(db, actor, 'external_games', {
      document: { enabled },
      note: `external games ${enabled ? 'on' : 'off'}`,
      baseVersion: version,
    })
    return true
  } catch (e) {
    if ((e as { problemCode?: string }).problemCode === 'config_unchanged') return false
    throw e
  }
}
