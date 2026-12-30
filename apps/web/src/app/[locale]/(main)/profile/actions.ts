'use server'

import { revalidatePath } from 'next/cache'
import { CARD_SPORTS, PlayerFigure, SportPositionInput } from '@scm/contract'
import {
  DomainError,
  getOwnProfile,
  getPlayerSports,
  prepareImageUpload,
  savePlayerPositions,
  savePlayerPreferences,
  updateOwnProfile,
  upsertPlayerProfile,
} from '@scm/core'
import { birthdayOf } from '@/lib/birthday'
import { fail, str, type ActionResult } from '@/lib/server/action'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { getStorage } from '@/lib/server/storage'

/**
 * The positions the form changes. One that is as it was is left alone, so saving a phone number does
 * not show teammates a position that was the player's own to see; `share.<sport>` does.
 */
async function changedPositions(formData: FormData, userId: string) {
  const { sports } = await getPlayerSports(await getDb(), { userId })
  return CARD_SPORTS.flatMap((sport) => {
    const value = formData.get(`position.${sport}`)
    const saved = sports.find((s) => s.sport === sport)
    const before = saved?.positions ?? []
    const share = formData.has(`share.${sport}`) && before.length > 0
    // Several saved ones choose none in the form: without a new choice they stay.
    if (typeof value !== 'string') return share ? [{ sport, positions: before }] : []
    const positions = value ? [value] : []
    const same = positions.length === before.length && positions[0] === before[0]
    return same && !share ? [] : [{ sport, positions }]
  })
}

/** The information page: everything on it with one button. */
export async function updateProfile(formData: FormData): Promise<ActionResult> {
  const session = await requireSession()
  const db = await getDb()
  const dateOfBirth = birthdayOf(
    str(formData, 'day'),
    str(formData, 'month'),
    str(formData, 'year'),
  )
  if (dateOfBirth === undefined) return fail('profileBirthdayInvalid')
  try {
    const positions = await changedPositions(formData, session.userId)
    if (!positions.every((p) => SportPositionInput.safeParse(p).success))
      return fail('validationFailed')
    let photoKey: string | undefined
    const file = formData.get('avatar')
    if (file instanceof File && file.size > 0) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const { key, contentType } = prepareImageUpload(`avatars/${session.userId}`, bytes)
      await getStorage().put(key, bytes, contentType)
      photoKey = key
    }
    const previous = (await getOwnProfile(db, { userId: session.userId })).photoKey
    await updateOwnProfile(
      db,
      { userId: session.userId },
      {
        name: str(formData, 'name') || undefined,
        // Their own earlier words: kept as they are until they take them back.
        ...(formData.has('removeNote') ? { position: null } : {}),
        phoneNumber: str(formData, 'phoneNumber') || null,
        dateOfBirth,
        ...(photoKey ? { photoKey } : {}),
      },
    )
    if (positions.length > 0) await savePlayerPositions(db, { userId: session.userId }, positions)
    if (photoKey && previous)
      await getStorage()
        .delete(previous)
        .catch(() => undefined)
    revalidatePath('/', 'layout')
    return { success: true, code: 'profileSaved' }
  } catch (err) {
    if (err instanceof DomainError) {
      return fail(err.code === 'validation_failed' ? 'profileAvatarInvalid' : 'profileSaveFailed')
    }
    console.error('[profile]', err)
    return fail('unexpected')
  }
}

/**
 * Creates the caller's player card (ADR 0039). The form shows the current terms and sends
 * their version back; core refuses any other version (consent, Decree 13).
 */
export async function createPlayerCard(formData: FormData): Promise<ActionResult> {
  const session = await requireSession()
  const province = str(formData, 'homeProvince')
  try {
    await upsertPlayerProfile(
      await getDb(),
      { userId: session.userId },
      {
        displayName: str(formData, 'displayName'),
        homeProvince: province || null,
        acceptedTermsVersion: str(formData, 'termsVersion'),
      },
    )
  } catch (err) {
    // Input the contract refuses (zod), whichever zod copy threw it.
    if (err instanceof Error && err.name === 'ZodError') return fail('playerCardInvalid')
    if (err instanceof DomainError) {
      return fail(err.code === 'conflict' ? 'playerCardTermsChanged' : 'playerCardInvalid')
    }
    console.error('[createPlayerCard]', err)
    return fail('unexpected')
  }
  revalidatePath('/', 'layout')
  return { success: true, code: 'playerCardCreated' }
}

/** The figure that stands for the caller on their own pages (ADR 0065); null is the neutral one. */
export async function saveFigure(figure: number | null): Promise<ActionResult> {
  const { userId } = await requireSession()
  const parsed = PlayerFigure.nullable().safeParse(figure)
  if (!parsed.success) return fail('validationFailed')
  try {
    await savePlayerPreferences(await getDb(), { userId }, { figure: parsed.data })
  } catch (err) {
    console.error('[figure]', err)
    return fail('unexpected')
  }
  revalidatePath('/', 'layout')
  return { success: true, code: 'figureSaved' }
}
