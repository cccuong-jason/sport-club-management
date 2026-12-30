import { beforeEach, expect, test, vi } from 'vitest'

// Which positions a save changes, and what it leaves alone. The queries themselves are tested in core.
const core = vi.hoisted(() => ({
  getOwnProfile: vi.fn(),
  getPlayerSports: vi.fn(),
  prepareImageUpload: vi.fn(),
  savePlayerPositions: vi.fn(),
  savePlayerPreferences: vi.fn(),
  updateOwnProfile: vi.fn(),
  upsertPlayerProfile: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@scm/core', () => ({ ...core, DomainError: class extends Error {} }))
vi.mock('@/lib/server/action', () => ({
  fail: (code: string) => ({ success: false, code }),
  str: (f: FormData, k: string) => String(f.get(k) ?? '').trim(),
}))
vi.mock('@/lib/server/db', () => ({ getDb: async () => 'db' }))
vi.mock('@/lib/server/storage', () => ({ getStorage: () => ({ put: vi.fn(), delete: vi.fn() }) }))
vi.mock('@/lib/server/session', () => ({ requireSession: async () => ({ userId: 'u1' }) }))
const { updateProfile } = await import('@/app/[locale]/(main)/profile/actions')

const form = (values: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries({ name: 'An', ...values })) f.set(k, v)
  return f
}
const saved = () => core.savePlayerPositions.mock.calls[0]?.[2]

beforeEach(() => {
  vi.resetAllMocks()
  core.getOwnProfile.mockResolvedValue({ photoKey: null })
  core.getPlayerSports.mockResolvedValue({
    main: 'football',
    sports: [
      { sport: 'football', positions: ['MID'], positionShared: false },
      { sport: 'volleyball', positions: ['setter', 'libero'], positionShared: true },
    ],
  })
})

test('a phone number alone shares and changes no position, and keeps the earlier words', async () => {
  const r = await updateProfile(form({ phoneNumber: '0900 000 001', 'position.football': 'MID' }))
  expect(r).toEqual({ success: true, code: 'profileSaved' })
  expect(core.savePlayerPositions).not.toHaveBeenCalled()
  const patch = core.updateOwnProfile.mock.calls[0]![2]
  expect(patch).toEqual({ name: 'An', phoneNumber: '0900 000 001', dateOfBirth: null })
})

test('a new choice, a position taken back, one shared, and one for a new sport', async () => {
  await updateProfile(form({ 'position.football': 'GK', 'position.volleyball': '' }))
  expect(saved()).toEqual([
    { sport: 'football', positions: ['GK'] },
    { sport: 'volleyball', positions: [] },
  ])
  core.savePlayerPositions.mockClear()
  await updateProfile(
    form({ 'position.football': 'MID', 'share.football': '1', 'position.tennis': 'singles' }),
  )
  expect(saved()).toEqual([
    { sport: 'football', positions: ['MID'] },
    { sport: 'tennis', positions: ['singles'] },
  ])
})

test('the earlier words go only when asked', async () => {
  await updateProfile(form({ removeNote: '1' }))
  expect(core.updateOwnProfile.mock.calls[0]![2]).toMatchObject({ position: null })
})

test('nothing is written for a day that never was, or another sport’s position', async () => {
  expect(await updateProfile(form({ day: '30', month: '2', year: '2000' }))).toEqual({
    success: false,
    code: 'profileBirthdayInvalid',
  })
  expect(await updateProfile(form({ 'position.tennis': 'GK' }))).toEqual({
    success: false,
    code: 'validationFailed',
  })
  expect(core.updateOwnProfile).not.toHaveBeenCalled()
  expect(core.savePlayerPositions).not.toHaveBeenCalled()
})
