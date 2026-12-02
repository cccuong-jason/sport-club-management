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
