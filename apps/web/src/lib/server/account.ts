import 'server-only'
import {
  finishAccountDeletion,
  getAccountDeletion,
  IdentityConflictError,
  markPhotoDeleted,
  purgeCardPhotos,
  syncUserEmail,
  type Database,
} from '@scm/core'
import { identityProvider } from './identity'
import { getStorage } from './storage'

/**
 * Takes the address over from the identity provider. Returns the address that counts now, and whether another account
 * here stands in the way of it.
 */
export async function syncEmail(
  db: Database,
  session: { clerkId: string; email: string },
): Promise<{ email: string; taken: boolean }> {
  const person = await identityProvider().load(session.clerkId)
  if (!person?.email) return { email: session.email, taken: false }
  try {
    await syncUserEmail(db, { clerkId: session.clerkId, email: person.email })
    return { email: person.email.toLowerCase(), taken: false }
  } catch (e) {
    if (e instanceof IdentityConflictError) return { email: session.email, taken: true }
    throw e
  }
}

/**
 * What a deletion still has to do outside our database: the photo, then the person at the identity provider.
 * Every step may be done again. Throws when one fails; the note of the deletion stays until all is done.
 */
export async function finishDeletion(db: Database, clerkId: string): Promise<void> {
  const deletion = await getAccountDeletion(db, clerkId)
  if (!deletion || deletion.finished) return
  if (deletion.photoKey) {
    await getStorage().delete(deletion.photoKey)
    await markPhotoDeleted(db, clerkId)
  }
  // The picture of the player card is on a list of its own; what fails stays there for the next run.
  await purgeCardPhotos(db, getStorage())
  await identityProvider().remove(clerkId)
  await finishAccountDeletion(db, clerkId)
}
