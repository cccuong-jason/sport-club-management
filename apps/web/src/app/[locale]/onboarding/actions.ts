'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { DomainError, createClub, requestToJoin, searchPublicClubs, type Sport } from '@scm/core'
import { fail, type ActionResult } from '@/lib/server/action'
import { getDb } from '@/lib/server/db'
import { ACTIVE_CLUB_COOKIE, requireSession } from '@/lib/server/session'

const SPORTS: Sport[] = [
  'football',
  'futsal',
  'basketball',
  'volleyball',
  'badminton',
  'tennis',
  'pickleball',
  'other',
]
const asSport = (s: unknown): Sport | null => (SPORTS.includes(s as Sport) ? (s as Sport) : null)

export async function createClubAction(formData: FormData): Promise<ActionResult> {
  const session = await requireSession()
  const name = String(formData.get('name') ?? '').trim()
  const sport = asSport(formData.get('sport'))
  if (name.length < 3) return fail('onboardingNameTooShort')
  if (!sport) return fail('onboardingSportRequired')
  let clubId: string
  try {
    ;({ clubId } = await createClub(
      await getDb(),
      { userId: session.userId },
      {
        name,
        sport,
        description: String(formData.get('description') ?? '') || null,
      },
    ))
  } catch (err) {
    if (err instanceof DomainError && err.code === 'conflict') {
      return fail('onboardingSameSportClub')
    }
    console.error('[createClub]', err)
    return fail('onboardingCreateFailed')
  }
  ;(await cookies()).set(ACTIVE_CLUB_COOKIE, clubId, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 30,
  })
  revalidatePath('/', 'layout')
  redirect('/dashboard')
}

/** Public clubs only; requires a signed-in user. */
export async function searchClubsAction(query: string, sport?: string) {
  const session = await requireSession()
  const clubs = await searchPublicClubs(
    await getDb(),
    { userId: session.userId },
    {
      query: query.slice(0, 80),
      sport: asSport(sport) ?? undefined,
      limit: 10,
    },
  )
  return { success: true, clubs: clubs.map((c) => ({ id: c.id, name: c.name, sport: c.sport })) }
}

export async function joinClubAction(clubId: string): Promise<ActionResult> {
  const session = await requireSession()
  try {
    await requestToJoin(await getDb(), { userId: session.userId }, clubId)
  } catch (err) {
    if (err instanceof DomainError) {
      return fail(err.code === 'conflict' ? 'onboardingJoinSameSport' : 'onboardingClubNotFound')
    }
    console.error('[joinClub]', err)
    return fail('onboardingJoinFailed')
  }
  revalidatePath('/', 'layout')
  redirect('/onboarding/pending')
}
