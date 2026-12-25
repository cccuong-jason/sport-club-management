'use server'

import { revalidatePath } from 'next/cache'
import { PlayerFigure } from '@scm/contract'
import {
  DomainError,
  getOwnProfile,
  prepareImageUpload,
  savePlayerPreferences,
  updateOwnProfile,
  upsertPlayerProfile,
} from '@scm/core'
import { fail, str, type ActionResult } from '@/lib/server/action'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { getStorage } from '@/lib/server/storage'

export async function updateProfile(formData: FormData): Promise<ActionResult> {
  const session = await requireSession()
  const db = await getDb()
  try {
    let photoKey: string | undefined
    const file = formData.get('avatar')
    if (file instanceof File && file.size > 0) {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const { key, contentType } = prepareImageUpload(`avatars/${session.userId}`, bytes)
      await getStorage().put(key, bytes, contentType)
      photoKey = key
    }
    const previous = (await getOwnProfile(db, { userId: session.userId })).photoKey
    const dob = str(formData, 'dateOfBirth')
    await updateOwnProfile(
      db,
      { userId: session.userId },
      {
        name: str(formData, 'name') || undefined,
        position: str(formData, 'position') || null,
        phoneNumber: str(formData, 'phoneNumber') || null,
        dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : null,
        ...(photoKey ? { photoKey } : {}),
      },
    )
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
        positions: formData.getAll('positions').filter((p) => typeof p === 'string'),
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
