'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { ACTIVE_CLUB_COOKIE, requireSession } from '@/lib/server/session'

/** Switches the active club. Only to a club where the user is an active member. */
export async function setClubContextAction(clubId: string) {
  const session = await requireSession()
  const ok = session.memberships.some((m) => m.clubId === clubId && m.status === 'active')
  if (ok) {
    const cookieStore = await cookies()
    cookieStore.set(ACTIVE_CLUB_COOKIE, clubId, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
    })
  }
  revalidatePath('/', 'layout')
  redirect('/dashboard')
}

/** Paths a club link may open after switching: a club page, never another site. */
const CLUB_PATH =
  /^\/(dashboard|team|events|calendar|voting|seasons|funds|reports|attendance|match-payments)(\/[\w-]+)*$/

/** Opens a page of one of the player's clubs: makes it the active club, then navigates. */
export async function openClubAction(clubId: string, path: string) {
  const session = await requireSession()
  const ok = session.memberships.some((m) => m.clubId === clubId && m.status === 'active')
  if (ok) {
    const cookieStore = await cookies()
    cookieStore.set(ACTIVE_CLUB_COOKIE, clubId, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
    })
  }
  revalidatePath('/', 'layout')
  redirect(ok && CLUB_PATH.test(path) ? path : '/teams')
}
