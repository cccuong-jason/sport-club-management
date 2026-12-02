import type { MembershipRole } from './members'

export type Role = MembershipRole

export function isAdmin(role?: Role | null): boolean {
  return role === 'admin'
}
