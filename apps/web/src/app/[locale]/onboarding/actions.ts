'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { DomainError, createClub, requestToJoin, searchPublicClubs, type Sport } from '@scm/core'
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

export async function createClubAction(formData: FormData) {
  const session = await requireSession()
  const name = String(formData.get('name') ?? '').trim()
  const sport = asSport(formData.get('sport'))
  if (name.length < 3) return { success: false, message: 'Tên CLB cần ít nhất 3 ký tự.' }
  if (!sport) return { success: false, message: 'Hãy chọn môn thể thao.' }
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
      return { success: false, message: 'Bạn đã ở trong một CLB cùng môn. Hãy rời CLB đó trước.' }
    }
    console.error('[createClub]', err)
    return { success: false, message: 'Không tạo được CLB, vui lòng thử lại.' }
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

export async function joinClubAction(clubId: string) {
  const session = await requireSession()
  try {
    await requestToJoin(await getDb(), { userId: session.userId }, clubId)
  } catch (err) {
    if (err instanceof DomainError) {
      return {
        success: false,
        message:
          err.code === 'conflict'
            ? 'Bạn đã ở (hoặc đang chờ duyệt) một CLB cùng môn.'
            : 'Không tìm thấy CLB.',
      }
    }
    console.error('[joinClub]', err)
    return { success: false, message: 'Không gửi được yêu cầu.' }
  }
  revalidatePath('/', 'layout')
  redirect('/onboarding/pending')
}
