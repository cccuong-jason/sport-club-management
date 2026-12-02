export type MembershipRole = 'admin' | 'member'
export type MembershipStatus = 'active' | 'inactive' | 'pending_approval' | 'leaving'

export type MembershipLike = {
  clubId: string
  userId: string
  status: MembershipStatus
}

/** Distinct user ids of active members of one club. */
export function getEligibleClubMemberIds(
  memberships: ReadonlyArray<MembershipLike>,
  clubId: string | undefined,
): string[] {
  if (!clubId) return []
  return Array.from(
    new Set(
      memberships
        .filter((m) => m.clubId === clubId && m.status === 'active')
        .map((m) => m.userId),
    ),
  )
}

/** A member who asked to leave is released automatically after this many days. */
export const LEAVE_AUTO_RELEASE_DAYS = 7

export function isLeaveExpired(leaveRequestedAt: Date | null, now: Date): boolean {
  if (!leaveRequestedAt) return false
  return now.getTime() - leaveRequestedAt.getTime() > LEAVE_AUTO_RELEASE_DAYS * 86_400_000
}
