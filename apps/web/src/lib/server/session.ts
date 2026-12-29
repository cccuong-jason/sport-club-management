import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  getAccountDeletion,
  getEmailHolder,
  getOwnProfile,
  getUserIdByClerkId,
  IdentityConflictError,
  resolveClubContext,
  syncUserEmail,
  upsertUserFromIdentity,
  type ClubContext,
  type Database,
  type MembershipSummary,
} from '@scm/core'
import { getDb } from './db'
import { identityProvider } from './identity'
import { fileUrl } from './storage'

export const ACTIVE_CLUB_COOKIE = 'active_club_context'

export type Session = {
  userId: string
  /** The identity provider's id of the same person. */
  clerkId: string
  name: string
  email: string
  photoUrl: string | null
  memberships: MembershipSummary[]
  /** Set only when the user is an active member of the selected club. */
  ctx: ClubContext | null
  activeClub: MembershipSummary | null
}

/**
 * Why somebody the identity provider knows has no account here (ADR 0069): `/account-problem` says so.
 */
export type SessionProblem =
  /** The primary address is not verified, or there is none. */
  | 'emailUnverified'
  /** The address belongs to another account here. */
  | 'emailTaken'
  /** Deleted here; at the identity provider it is not (yet). */
  | 'deletionUnfinished'
  /** Deleted; only this session is still there. */
  | 'deleted'

/** The account for a person who signs in here for the first time. */
async function firstSignIn(
  db: Database,
  clerkId: string,
): Promise<{ userId: string } | { problem: SessionProblem } | null> {
  const deletion = await getAccountDeletion(db, clerkId)
  if (deletion) return { problem: deletion.finished ? 'deleted' : 'deletionUnfinished' }
  const provider = identityProvider()
  const person = await provider.load(clerkId)
  if (!person) return null
  const { email, name } = person
  if (!email) return { problem: 'emailUnverified' }
  const signUp = async () => ({
    userId: (await upsertUserFromIdentity(db, { clerkId, email, name })).id,
  })
  try {
    return await signUp()
  } catch (e) {
    if (!(e instanceof IdentityConflictError)) throw e
    try {
      // Whoever has the address here may have moved to another one since: then it is free.
      const holder = await getEmailHolder(db, email)
      const now = holder && (await provider.load(holder))
      if (now && now.email && now.email.toLowerCase() !== email.toLowerCase()) {
        await syncUserEmail(db, { clerkId: holder, email: now.email })
        return await signUp()
      }
    } catch (again) {
      if (!(again instanceof IdentityConflictError)) throw again
    }
    return { problem: 'emailTaken' }
  }
}

const loadSession = cache(async (): Promise<Session | { problem: SessionProblem } | null> => {
  const clerkId = await identityProvider().currentId()
  if (!clerkId) return null
  const db = await getDb()
  let userId = await getUserIdByClerkId(db, clerkId)
  if (!userId) {
    const first = await firstSignIn(db, clerkId)
    if (!first || 'problem' in first) return first
    userId = first.userId
  }
  const [profile, cookieStore] = await Promise.all([getOwnProfile(db, { userId }), cookies()])
  const { ctx, memberships } = await resolveClubContext(
    db,
    { userId },
    cookieStore.get(ACTIVE_CLUB_COOKIE)?.value,
  )
  return {
    userId,
    clerkId,
    name: profile.name,
    email: profile.email,
    photoUrl: fileUrl(profile.photoKey),
    memberships,
    ctx,
    activeClub: memberships.find((m) => m.clubId === ctx?.clubId) ?? null,
  }
})

/** The signed-in user, their memberships and the active club context. Cached per request. */
export async function getSession(): Promise<Session | null> {
  const session = await loadSession()
  return session && 'problem' in session ? null : session
}

/** Why a signed-in person has no session here; null when nothing is wrong. */
export async function getSessionProblem(): Promise<SessionProblem | null> {
  const session = await loadSession()
  return session && 'problem' in session ? session.problem : null
}

export async function requireSession(): Promise<Session> {
  const session = await loadSession()
  if (!session) redirect('/')
  if ('problem' in session) redirect('/account-problem')
  return session
}

/**
 * For Teams screens only: an active membership, or a redirect to "My teams", which shows
 * how to join or create one (and pending requests). Home, Games, Profile and Venues work
 * without a club (ADR 0051).
 */
export async function requireClub(): Promise<{ session: Session; ctx: ClubContext }> {
  const session = await requireSession()
  if (!session.ctx) redirect('/teams')
  return { session, ctx: session.ctx }
}

/** For admin-only screens. Members are sent back to the dashboard. */
export async function requireAdmin(): Promise<{ session: Session; ctx: ClubContext }> {
  const r = await requireClub()
  if (r.ctx.role !== 'admin') redirect('/dashboard')
  return r
}
