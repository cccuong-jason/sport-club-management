import 'server-only'
import type { PlayerPreferencesView } from '@scm/contract'
import { getPlayerPreferences } from '@scm/core'
import { cache } from 'react'
import { parseLevel } from '@/lib/finder'
import { getDb } from './db'
import { loadMyGames } from './games'
import type { Session } from './session'

/*
 * What the player said suits them (ADR 0064): it orders and filters what they see, and is shown to
 * nobody else.
 */

export const loadPreferences = cache(
  async (session: Session): Promise<PlayerPreferencesView | null> =>
    getPlayerPreferences(await getDb(), { userId: session.userId }),
)

export const suitLevelOf = (p: PlayerPreferencesView | null) =>
  p?.suitLevel ? parseLevel(String(p.suitLevel)) : null

/** Nothing on record yet: no team (nor a request to one), no game and no answer. */
export async function isNewcomer(session: Session): Promise<boolean> {
  if (session.memberships.length > 0) return false
  const [answers, games] = await Promise.all([loadPreferences(session), loadMyGames(session)])
  return answers === null && games.length === 0
}
