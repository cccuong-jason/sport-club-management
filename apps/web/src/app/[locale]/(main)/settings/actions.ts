'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { setActiveClub } from '@/lib/server/active-club'
import { requireSession } from '@/lib/server/session'

/** Switches the active club. Only to a club where the user is an active member. */
export async function setClubContextAction(clubId: string) {
  const session = await requireSession()
  await setActiveClub(session, clubId)
  revalidatePath('/', 'layout')
  redirect('/dashboard')
}

/** Paths a club link may open after switching: a club page, never another site. */
const CLUB_PATH =
  /^\/(dashboard|team|events|calendar|voting|seasons|funds|reports|attendance|match-payments)(\/[\w-]+)*$/

/** Opens a page of one of the player's clubs: makes it the active club, then navigates. */
export async function openClubAction(clubId: string, path: string) {
  const session = await requireSession()
  const ok = await setActiveClub(session, clubId)
  revalidatePath('/', 'layout')
  redirect(ok && CLUB_PATH.test(path) ? path : '/teams')
}
