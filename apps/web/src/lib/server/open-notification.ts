import 'server-only'
import { DomainError, markNotificationRead } from '@scm/core'
import { setActiveClub } from './active-club'
import { getDb } from './db'
import type { Session } from './session'

/**
 * Where a notification leads, for the bell and for a push: its game, or its club's page with that club made the
 * active one. It counts as read from then on. Home for one that is nobody's (a test) or somebody else's.
 */
export async function openNotification(session: Session, id: string): Promise<string> {
  try {
    const n = await markNotificationRead(await getDb(), { userId: session.userId }, id)
    if (n.gameId) return `/games/${n.gameId}`
    if (n.clubId && (await setActiveClub(session, n.clubId))) return '/team'
  } catch (e) {
    if (!(e instanceof DomainError)) throw e
  }
  return '/home'
}
