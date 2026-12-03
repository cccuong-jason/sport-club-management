import type { MembershipRole } from './members'

/** Who is acting and in which club, without the role. Enough for pure domain helpers. */
export type ClubScope = {
  clubId: string
  userId: string
}

/**
 * Who is acting, in which club, with which role. Every tenant-scoped repository
 * takes one; clubId is required by the type, never optional. Build it with
 * resolveClubContext(), which checks the user is an active member.
 */
export type ClubContext = ClubScope & {
  role: MembershipRole
}

/** An authenticated user outside any club (onboarding, profile, club search). */
export type UserContext = {
  userId: string
}

export class DomainError extends Error {
  constructor(
    readonly code: 'validation_failed' | 'forbidden' | 'not_found' | 'conflict',
    message: string,
  ) {
    super(message)
    this.name = 'DomainError'
  }
}
