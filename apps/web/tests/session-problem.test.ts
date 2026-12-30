import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// Who gets in, and who is told why not. The database and the identity provider are stand-ins; the real queries have
// their tests in core (`account.int.test.ts`).
class Conflict extends Error {}
const core = vi.hoisted(() => ({
  getAccountDeletion: vi.fn(),
  getEmailHolder: vi.fn(),
  getOwnProfile: vi.fn(),
  getUserIdByClerkId: vi.fn(),
  resolveClubContext: vi.fn(),
  syncUserEmail: vi.fn(),
  upsertUserFromIdentity: vi.fn(),
}))
const provider = vi.hoisted(() => ({ currentId: vi.fn(), load: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('react', async (original) => ({
  ...(await original<object>()),
  cache: <T>(f: T) => f,
}))
vi.mock('@scm/core', () => ({ ...core, IdentityConflictError: Conflict }))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`)
  },
}))
vi.mock('@/lib/server/db', () => ({ getDb: async () => 'db' }))
vi.mock('@/lib/server/storage', () => ({ fileUrl: () => null }))
vi.mock('@/lib/server/identity', () => ({ identityProvider: () => provider }))
const { getSession, getSessionProblem, requireSession } = await import('@/lib/server/session')

beforeEach(() => {
  provider.currentId.mockResolvedValue('user_1')
  provider.load.mockResolvedValue({ email: 'new@example.com', name: 'New' })
  core.getUserIdByClerkId.mockResolvedValue(null)
  core.getAccountDeletion.mockResolvedValue(null)
  core.upsertUserFromIdentity.mockResolvedValue({ id: 'u1' })
  core.getOwnProfile.mockResolvedValue({ name: 'New', email: 'new@example.com', photoKey: null })
  core.resolveClubContext.mockResolvedValue({ ctx: null, memberships: [] })
})
afterEach(() => vi.resetAllMocks())

test('nobody signed in: no session, no problem', async () => {
  provider.currentId.mockResolvedValue(null)
  expect(await getSession()).toBeNull()
  expect(await getSessionProblem()).toBeNull()
  await expect(requireSession()).rejects.toThrow('to /')
})

test('somebody known is not asked for at the provider again', async () => {
  core.getUserIdByClerkId.mockResolvedValue('u1')
  expect(await getSession()).toMatchObject({ userId: 'u1', clerkId: 'user_1' })
  expect(provider.load).not.toHaveBeenCalled()
})

test('the first sign-in takes the address the provider vouches for', async () => {
  expect(await getSession()).toMatchObject({ userId: 'u1' })
  expect(core.upsertUserFromIdentity).toHaveBeenCalledWith('db', {
    clerkId: 'user_1',
    email: 'new@example.com',
    name: 'New',
  })
})

describe('no account here', () => {
  const expectProblem = async (problem: string) => {
    expect(await getSession()).toBeNull()
    expect(await getSessionProblem()).toBe(problem)
    await expect(requireSession()).rejects.toThrow('to /account-problem')
  }

  test('an address that is not verified makes no account and links to none', async () => {
    provider.load.mockResolvedValue({ email: null, name: 'New' })
    await expectProblem('emailUnverified')
    expect(core.upsertUserFromIdentity).not.toHaveBeenCalled()
  })

  test('a deleted account stays deleted, whether or not the provider has forgotten it', async () => {
    core.getAccountDeletion.mockResolvedValue({ photoKey: null, finished: false })
    await expectProblem('deletionUnfinished')
    core.getAccountDeletion.mockResolvedValue({ photoKey: null, finished: true })
    await expectProblem('deleted')
    expect(core.upsertUserFromIdentity).not.toHaveBeenCalled()
  })

  test('an address another account still has', async () => {
    core.upsertUserFromIdentity.mockRejectedValue(new Conflict())
    core.getEmailHolder.mockResolvedValue('user_2')
    provider.load.mockImplementation(async (id: string) => ({
      email: id === 'user_2' ? 'NEW@example.com' : 'new@example.com',
      name: 'x',
    }))
    await expectProblem('emailTaken')
    expect(core.syncUserEmail).not.toHaveBeenCalled()
  })

  test('an address whose holder is unknown to the provider is not given away', async () => {
    core.upsertUserFromIdentity.mockRejectedValue(new Conflict())
    core.getEmailHolder.mockResolvedValue('user_2')
    provider.load.mockImplementation(async (id: string) =>
      id === 'user_2' ? null : { email: 'new@example.com', name: 'x' },
    )
    await expectProblem('emailTaken')
    expect(core.syncUserEmail).not.toHaveBeenCalled()
  })
})

test('an address its holder has moved away from is free', async () => {
  core.upsertUserFromIdentity.mockRejectedValueOnce(new Conflict())
  core.getEmailHolder.mockResolvedValue('user_2')
  provider.load.mockImplementation(async (id: string) => ({
    email: id === 'user_2' ? 'moved@example.com' : 'new@example.com',
    name: 'x',
  }))
  expect(await getSession()).toMatchObject({ userId: 'u1' })
  expect(core.syncUserEmail).toHaveBeenCalledWith('db', {
    clerkId: 'user_2',
    email: 'moved@example.com',
  })
})

test('any other failure is not taken for a conflict', async () => {
  core.upsertUserFromIdentity.mockRejectedValue(new Error('database is down'))
  await expect(getSession()).rejects.toThrow('database is down')
})
