'use server'

import { revalidatePath } from 'next/cache'
import type { CardLookInput, CardPhotoInput, PhotoReportReason } from '@scm/contract'
import {
  CARD_PHOTO_BUDGET,
  deleteCardPhoto,
  pgRateLimiter,
  PHOTO_REPORT_BUDGET,
  reportCardPhoto,
  setCardLook,
  setCardPhoto,
  setCardVisibility,
} from '@scm/core'
import { playerCardRules } from '@/lib/server/player'
import { fail, personAction, type ActionResult } from '@/lib/server/action'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { getStorage } from '@/lib/server/storage'

const shown = (r: ActionResult): ActionResult => {
  revalidatePath('/', 'layout')
  return { success: r.success, code: r.code }
}

/** Counted with what the same person sends through the API. */
async function within(budget: typeof CARD_PHOTO_BUDGET | typeof PHOTO_REPORT_BUDGET) {
  const { userId } = await requireSession()
  return (await pgRateLimiter(await getDb(), budget).take(`user:${userId}`, Date.now())).allowed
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
    // Before it is decoded.
    if (!(await within(CARD_PHOTO_BUDGET))) return fail('cardPhotoTooMany')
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

/** Shows the card to anybody with its link, or to nobody but its owner. Core checks the value. */
export async function saveVisibility(visibility: 'public' | 'private'): Promise<ActionResult> {
  return shown(
    await personAction((db, user) => setCardVisibility(db, user, { visibility }), {
      success: visibility === 'public' ? 'cardPublic' : 'cardPrivate',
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
  if (!(await within(PHOTO_REPORT_BUDGET))) return fail('cardReportTooMany')
  return shown(
    await personAction((db, user) => reportCardPhoto(db, user, slug, { reason }), {
      success: 'cardPhotoReported',
    }),
  )
}
