import { expect, test } from 'vitest'
import { getEligibleClubMemberIds, isLeaveExpired } from '../src/domain/members'
import { isAdmin } from '../src/domain/rbac'

test('getEligibleClubMemberIds keeps only active members from the given club', () => {
  const ids = getEligibleClubMemberIds(
    [
      { clubId: 'club-a', userId: 'user-1', status: 'active' },
      { clubId: 'club-a', userId: 'user-2', status: 'pending_approval' },
      { clubId: 'club-a', userId: 'user-3', status: 'inactive' },
      { clubId: 'club-b', userId: 'user-4', status: 'active' },
      { clubId: 'club-a', userId: 'user-1', status: 'active' },
    ],
    'club-a',
  )
  expect(ids).toEqual(['user-1'])
})

test('returns an empty list when no club id is provided', () => {
  expect(
    getEligibleClubMemberIds([{ clubId: 'club-a', userId: 'user-1', status: 'active' }], undefined),
  ).toEqual([])
})

test('leave requests expire after seven days', () => {
  const now = new Date('2026-12-10T00:00:00Z')
  expect(isLeaveExpired(null, now)).toBe(false)
  expect(isLeaveExpired(new Date('2026-12-04T00:00:00Z'), now)).toBe(false)
  expect(isLeaveExpired(new Date('2026-12-02T23:59:59Z'), now)).toBe(true)
})

test('isAdmin only returns true for admin roles', () => {
  expect(isAdmin('admin')).toBe(true)
  expect(isAdmin('member')).toBe(false)
  expect(isAdmin(null)).toBe(false)
  expect(isAdmin(undefined)).toBe(false)
})
