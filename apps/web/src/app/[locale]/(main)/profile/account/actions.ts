'use server'

import {
  AccountDeletionBlockedError,
  deleteOwnAccount,
  getAccountDeletion,
  isEmailTaken,
} from '@scm/core'
import { revalidatePath } from 'next/cache'
import type { ActionResult } from '@/lib/action-result'
import { finishDeletion, syncEmail } from '@/lib/server/account'
import { fail } from '@/lib/server/action'
import { getDb } from '@/lib/server/db'
import { identityProvider } from '@/lib/server/identity'
import { requireSession } from '@/lib/server/session'

/*
 * What of the account needs our server (ADR 0069). Nobody is named in a request: whose account it is comes
 * from the session, and every address from the identity provider.
 */

/** Before a verified address becomes the primary one: whether another account here has it. */
export async function checkNewEmailAction(emailId: string): Promise<ActionResult> {
  const session = await requireSession()
  if (typeof emailId !== 'string' || emailId.length > 100) return fail('validationFailed')
  const email = await identityProvider().verifiedEmail(session.clerkId, emailId)
  if (!email) return fail('accountEmailUnverified')
  if (await isEmailTaken(await getDb(), { userId: session.userId }, email))
    return fail('accountEmailTaken')
  return { success: true, code: 'accountEmailFree' }
}

/** After the primary address changed at the identity provider. */
export async function syncEmailAction(): Promise<ActionResult> {
  const session = await requireSession()
  const { taken } = await syncEmail(await getDb(), session)
  if (taken) return fail('accountEmailTaken')
  revalidatePath('/[locale]/(main)', 'layout')
  return { success: true, code: 'accountEmailSaved' }
}

/**
 * Deletes the caller's account: here in one transaction, then the photo and the identity. If the second half fails,
 * the first stands and `/account-problem` offers to finish it.
 */
export async function deleteAccountAction(): Promise<ActionResult> {
  const session = await requireSession()
  const provider = identityProvider()
  if (!(await provider.recentlyVerified())) return fail('accountVerifyAgain')
  const db = await getDb()
  try {
    await deleteOwnAccount(db, { userId: session.userId })
  } catch (e) {
    if (e instanceof AccountDeletionBlockedError) return fail('accountDeletionBlocked')
    console.error('[account] deletion failed', e instanceof Error ? e.name : 'unknown')
    return fail('unexpected')
  }
  return finish(session.clerkId)
}

/** The second half again, for a session whose account here is already gone. */
export async function finishDeletionAction(): Promise<ActionResult> {
  const clerkId = await identityProvider().currentId()
  // Only somebody who has deleted their account gets past this.
  if (!clerkId || !(await getAccountDeletion(await getDb(), clerkId))) return fail('notFound')
  return finish(clerkId)
}

async function finish(clerkId: string): Promise<ActionResult> {
  try {
    await finishDeletion(await getDb(), clerkId)
    return { success: true, code: 'accountDeleted' }
  } catch (e) {
    // The name only: an error of the provider can carry the person's data.
    console.error('[account] deletion unfinished', e instanceof Error ? e.name : 'unknown')
    return fail('accountDeletionUnfinished')
  }
}
