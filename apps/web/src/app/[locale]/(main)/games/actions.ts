'use server'

import { revalidatePath } from 'next/cache'
import { GAME_POSITIONS, type GamePosition } from '@scm/contract'
import { acceptMatchPost, joinGame } from '@scm/core'
import { fail, personAction, type ActionResult } from '@/lib/server/action'
import { requireSession } from '@/lib/server/session'
import { opsConfig } from '@/lib/server/staff'

/*
 * What a match card does (ADR 0051, card v5). A game of individual players is joined as the
 * signed-in person (ADR 0053); a match post is accepted for a club the caller runs. Core and RLS
 * decide what they may do; results are codes under `Actions`.
 */

const refresh = () => {
  revalidatePath('/games', 'layout')
  revalidatePath('/home')
}

export async function joinGameAction(
  gameId: string,
  opts: { position?: string; shareToken?: string } = {},
): Promise<ActionResult> {
  const position = (GAME_POSITIONS as readonly string[]).includes(opts.position ?? '')
    ? (opts.position as GamePosition)
    : null
  const r = await personAction(
    (db, user) => joinGame(db, user, gameId, { position, shareToken: opts.shareToken ?? null }),
    { success: 'gamesJoined' },
  )
  if (!r.success) return { success: false, code: r.code }
  refresh()
  const place = r.result?.myPlace
  if (place?.state === 'waitlisted')
    return {
      success: true,
      code: 'gamesJoinedWaitlist',
      values: { position: place.waitlistPosition ?? 1 },
    }
  return { success: true, code: place?.state === 'requested' ? 'gamesRequested' : 'gamesJoined' }
}

/** Takes another club's match post for a club where the caller is an admin (its captain). */
export async function acceptMatchAction(clubId: string, shareToken: string): Promise<ActionResult> {
  const session = await requireSession()
  const club = session.memberships.find(
    (m) => m.clubId === clubId && m.status === 'active' && m.role === 'admin',
  )
  if (!club) return fail('forbidden')
  const r = await personAction(
    async (db, user) => {
      // The same rule as the API's: a deposit needs a verified phone unless the config says not.
      const phone = await (await opsConfig()).get('phone_verification')
      return acceptMatchPost(
        db,
        { clubId: club.clubId, userId: user.userId, role: club.role },
        shareToken,
        new Date(),
        { requireVerifiedPhoneForDeposits: phone?.requireVerifiedPhoneForDeposits ?? true },
      )
    },
    { success: 'matchAccepted' },
  )
  if (r.success) refresh()
  return { success: r.success, code: r.code }
}
