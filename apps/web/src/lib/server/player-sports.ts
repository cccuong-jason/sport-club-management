import 'server-only'
import { cache } from 'react'
import { getPlayerSports } from '@scm/core'
import type { PlayerSportsView } from '@scm/contract'
import { getDb } from './db'
import { activeClubs } from './player'
import type { Session } from './session'

/** The player's sports, the main one first (ADR 0070); the main one's colour is on their pages. */
export const loadPlayerSports = cache(async (session: Session): Promise<PlayerSportsView> =>
  getPlayerSports(
    await getDb(),
    { userId: session.userId },
    activeClubs(session).map((c) => c.sport),
  ),
)
