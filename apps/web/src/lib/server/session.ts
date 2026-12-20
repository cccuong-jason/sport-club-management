import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  getOwnProfile,
  getUserIdByClerkId,
  resolveClubContext,
  upsertUserFromIdentity,
  type ClubContext,
  type MembershipSummary,
} from '@scm/core'
import { isClerkConfigured } from '@/lib/clerk-env'
import { getDb } from './db'
import { fileUrl } from './storage'
import { TEST_AUTH_COOKIE, verifyTestSession } from './test-auth'

export const ACTIVE_CLUB_COOKIE = 'active_club_context'

export type Session = {
  userId: string
  name: string
  email: string
  photoUrl: string | null
  memberships: MembershipSummary[]
  /** Set only when the user is an active member of the selected club. */
  ctx: ClubContext | null
  activeClub: MembershipSummary | null
}

type Identity = {
  clerkId: string
  /** Profile from the identity provider, fetched only on first sign-in. */
  load: () => Promise<{ email: string; name: string } | null>
}

async function currentIdentity(): Promise<Identity | null> {
  if (isClerkConfigured()) {
    const { auth, currentUser } = await import('@clerk/nextjs/server')
    const { userId } = await auth()
    if (!userId) return null
    return {
      clerkId: userId,
      load: async () => {
        const u = await currentUser()
        const email = u?.emailAddresses[0]?.emailAddress
        if (!u || !email) return null
        const name = `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || email.split('@')[0]!
        return { email, name }
      },
    }
  }
  const clerkId = verifyTestSession((await cookies()).get(TEST_AUTH_COOKIE)?.value)
  return clerkId ? { clerkId, load: async () => null } : null
}

/** The signed-in user, their memberships and the active club context. Cached per request. */
export const getSession = cache(async (): Promise<Session | null> => {
  const identity = await currentIdentity()
  if (!identity) return null
  const db = await getDb()
  let userId = await getUserIdByClerkId(db, identity.clerkId)
  if (!userId) {
    const profile = await identity.load()
    if (!profile) return null
    userId = (await upsertUserFromIdentity(db, { clerkId: identity.clerkId, ...profile })).id
  }
  const [profile, cookieStore] = await Promise.all([getOwnProfile(db, { userId }), cookies()])
  const { ctx, memberships } = await resolveClubContext(
    db,
    { userId },
    cookieStore.get(ACTIVE_CLUB_COOKIE)?.value,
  )
  return {
    userId,
    name: profile.name,
    email: profile.email,
    photoUrl: fileUrl(profile.photoKey),
    memberships,
    ctx,
    activeClub: memberships.find((m) => m.clubId === ctx?.clubId) ?? null,
  }
})

export async function requireSession(): Promise<Session> {
  const session = await getSession()
  if (!session) redirect('/')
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
