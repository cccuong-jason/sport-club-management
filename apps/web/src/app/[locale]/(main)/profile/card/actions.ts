'use server'

import { revalidatePath } from 'next/cache'
import type { CardLookInput, CardPhotoInput, PhotoReportReason } from '@scm/contract'
import { deleteCardPhoto, reportCardPhoto, setCardLook, setCardPhoto } from '@scm/core'
import { playerCardRules } from '@/lib/server/player'
import { personAction, type ActionResult } from '@/lib/server/action'
import { getStorage } from '@/lib/server/storage'

const shown = (r: ActionResult): ActionResult => {
  revalidatePath('/', 'layout')
  return { success: r.success, code: r.code }
}

/**
 * Saves the card: a finished picture first, if there is a new one, then design and colour. Core
 * checks all of it again: a design has to be earned, and the picture is decoded and written anew.
 */
export async function saveCard(
  look: CardLookInput,
  photo: CardPhotoInput | null,
): Promise<ActionResult> {
  const rules = await playerCardRules()
  if (photo) {
    const r = await personAction(
      (db, user) => setCardPhoto(db, getStorage(), user, photo, new Date(), rules),
      { success: 'cardSaved' },
    )
    if (!r.success)
      return shown(r.code === 'validationFailed' ? { ...r, code: 'cardPhotoInvalid' } : r)
  }
  return shown(
    await personAction((db, user) => setCardLook(db, user, look, new Date(), rules), {
      success: 'cardSaved',
      problems: { design_not_earned: 'cardDesignLocked' },
    }),
  )
}

export async function removeCardPhoto(): Promise<ActionResult> {
  return shown(
    await personAction((db, user) => deleteCardPhoto(db, getStorage(), user), {
      success: 'cardPhotoRemoved',
    }),
  )
}

/** Hides somebody's picture until it has been looked at. */
export async function reportPhoto(slug: string, reason: PhotoReportReason): Promise<ActionResult> {
  return shown(
    await personAction((db, user) => reportCardPhoto(db, user, slug, { reason }), {
      success: 'cardPhotoReported',
    }),
  )
}
