'use server'

import { revalidatePath } from 'next/cache'
import { DomainError, getOwnProfile, prepareImageUpload, updateOwnProfile } from '@scm/core'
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
