import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

// The order of a deletion, and what is asked of whom. The queries themselves are tested in core.
class Blocked extends Error {}
class Conflict extends Error {}
const log: string[] = []
const core = vi.hoisted(() => ({
  deleteOwnAccount: vi.fn(),
  finishAccountDeletion: vi.fn(),
  getAccountDeletion: vi.fn(),
  isEmailTaken: vi.fn(),
  markPhotoDeleted: vi.fn(),
  purgeCardPhotos: vi.fn(),
  syncUserEmail: vi.fn(),
}))
const provider = vi.hoisted(() => ({
  currentId: vi.fn(),
  load: vi.fn(),
  recentlyVerified: vi.fn(),
  remove: vi.fn(),
  verifiedEmail: vi.fn(),
}))
const drop = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@scm/core', () => ({
  ...core,
  AccountDeletionBlockedError: Blocked,
  IdentityConflictError: Conflict,
}))
vi.mock('@/lib/server/action', () => ({ fail: (code: string) => ({ success: false, code }) }))
vi.mock('@/lib/server/db', () => ({ getDb: async () => 'db' }))
vi.mock('@/lib/server/storage', () => ({ getStorage: () => ({ delete: drop }) }))
vi.mock('@/lib/server/identity', () => ({ identityProvider: () => provider }))
vi.mock('@/lib/server/session', () => ({
  requireSession: async () => ({ userId: 'u1', clerkId: 'user_1', email: 'old@example.com' }),
}))
const a = await import('@/app/[locale]/(main)/profile/account/actions')

const note = (name: string) => async () => {
  log.push(name)
}
beforeEach(() => {
  log.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  provider.currentId.mockResolvedValue('user_1')
  provider.recentlyVerified.mockResolvedValue(true)
  provider.remove.mockImplementation(note('identity'))
  drop.mockImplementation(note('photo'))
  core.deleteOwnAccount.mockImplementation(note('ours'))
  core.markPhotoDeleted.mockImplementation(note('photo noted'))
  core.purgeCardPhotos.mockImplementation(note('card photos'))
  core.finishAccountDeletion.mockImplementation(note('finished'))
  core.getAccountDeletion.mockResolvedValue({ photoKey: 'avatars/u1/a.jpg', finished: false })
})
afterEach(() => {
  vi.resetAllMocks()
  vi.restoreAllMocks()
})

describe('deleting', () => {
  test('ours, the photo, the identity; whose account it is comes from the session', async () => {
    expect(await a.deleteAccountAction()).toEqual({ success: true, code: 'accountDeleted' })
    expect(log).toEqual(['ours', 'photo', 'photo noted', 'card photos', 'identity', 'finished'])
    expect(core.deleteOwnAccount).toHaveBeenCalledWith('db', { userId: 'u1' })
    expect(provider.remove).toHaveBeenCalledWith('user_1')
    expect(a.deleteAccountAction).toHaveLength(0)
  })

  test('nothing happens without a fresh proof', async () => {
    provider.recentlyVerified.mockResolvedValue(false)
    expect((await a.deleteAccountAction()).code).toBe('accountVerifyAgain')
    expect(log).toEqual([])
  })

  test('nothing outside is touched when ours is blocked or fails', async () => {
    core.deleteOwnAccount.mockRejectedValueOnce(new Blocked())
    expect((await a.deleteAccountAction()).code).toBe('accountDeletionBlocked')
    core.deleteOwnAccount.mockRejectedValueOnce(new Error('someone@example.com'))
    expect((await a.deleteAccountAction()).code).toBe('unexpected')
    expect(log).toEqual([])
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('example.com')
  })

  test('the provider fails: said so, and a second try does only what is left', async () => {
    provider.remove.mockRejectedValueOnce(new Error('someone@example.com'))
    expect((await a.deleteAccountAction()).code).toBe('accountDeletionUnfinished')
    expect(log).toEqual(['ours', 'photo', 'photo noted', 'card photos'])
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('example.com')
    log.length = 0
    core.getAccountDeletion.mockResolvedValue({ photoKey: null, finished: false })
    expect(await a.finishDeletionAction()).toEqual({ success: true, code: 'accountDeleted' })
    expect(log).toEqual(['card photos', 'identity', 'finished'])
  })

  test('finishing is only for who has deleted their account here', async () => {
    core.getAccountDeletion.mockResolvedValue(null)
    expect((await a.finishDeletionAction()).code).toBe('notFound')
    provider.currentId.mockResolvedValue(null)
    expect((await a.finishDeletionAction()).code).toBe('notFound')
    expect(log).toEqual([])
  })
})

describe('the address', () => {
  test('a new one is looked up at the provider by its id, and must be verified', async () => {
    provider.verifiedEmail.mockResolvedValueOnce(null)
    expect((await a.checkNewEmailAction('em_2')).code).toBe('accountEmailUnverified')
    provider.verifiedEmail.mockResolvedValue('new@example.com')
    core.isEmailTaken.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect((await a.checkNewEmailAction('em_2')).code).toBe('accountEmailTaken')
    expect((await a.checkNewEmailAction('em_2')).success).toBe(true)
    expect(provider.verifiedEmail).toHaveBeenCalledWith('user_1', 'em_2')
    expect((await a.checkNewEmailAction({ $ne: 1 } as never)).code).toBe('validationFailed')
  })

  test('ours follows the provider; an unverified one or a conflict changes nothing', async () => {
    provider.load.mockResolvedValueOnce({ email: 'New@example.com', name: '' })
    expect((await a.syncEmailAction()).success).toBe(true)
    expect(core.syncUserEmail).toHaveBeenCalledWith('db', {
      clerkId: 'user_1',
      email: 'New@example.com',
    })
    provider.load.mockResolvedValueOnce({ email: null, name: '' })
    await a.syncEmailAction()
    expect(core.syncUserEmail).toHaveBeenCalledTimes(1)
    provider.load.mockResolvedValueOnce({ email: 'x@example.com', name: '' })
    core.syncUserEmail.mockRejectedValueOnce(new Conflict())
    expect((await a.syncEmailAction()).code).toBe('accountEmailTaken')
  })
})
