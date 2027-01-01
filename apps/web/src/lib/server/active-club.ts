import 'server-only'
import { cookies } from 'next/headers'
import { ACTIVE_CLUB_COOKIE, type Session } from './session'

/** Makes one of the person's clubs the active one. False, and nothing changes, when they are not in it. */
export async function setActiveClub(session: Session, clubId: string): Promise<boolean> {
  if (!session.memberships.some((m) => m.clubId === clubId && m.status === 'active')) return false
  const cookieStore = await cookies()
  cookieStore.set(ACTIVE_CLUB_COOKIE, clubId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 30,
  })
  return true
}
