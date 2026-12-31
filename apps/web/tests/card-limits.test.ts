import { beforeEach, expect, test, vi } from 'vitest'

/*
 * Saving a picture and reporting one from the web (ADR 0076): over the budget nothing is decoded
 * or reported, the person is told, and design and colour alone are never counted.
 */

const core = vi.hoisted(() => ({
  CARD_PHOTO_BUDGET: { scope: 'photo' },
  PHOTO_REPORT_BUDGET: { scope: 'report' },
  deleteCardPhoto: vi.fn(),
  pgRateLimiter: vi.fn(),
  reportCardPhoto: vi.fn(),
  setCardLook: vi.fn(),
  setCardPhoto: vi.fn(),
}))
const take = vi.hoisted(() => vi.fn())
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@scm/core', () => core)
vi.mock('@/lib/server/player', () => ({ playerCardRules: async () => ({}) }))
vi.mock('@/lib/server/storage', () => ({ getStorage: () => ({}) }))
vi.mock('@/lib/server/db', () => ({ getDb: async () => 'db' }))
vi.mock('@/lib/server/session', () => ({ requireSession: async () => ({ userId: 'u1' }) }))
vi.mock('@/lib/server/action', () => ({
  fail: (code: string) => ({ success: false, code }),
  personAction: async (
    body: (db: string, user: { userId: string }) => Promise<unknown>,
    codes: { success: string },
  ) => {
    await body('db', { userId: 'u1' })
    return { success: true, code: codes.success }
  },
}))
const { reportPhoto, saveCard } = await import('@/app/[locale]/(main)/profile/card/actions')

const look = { design: 'home_ground' as const, colour: null }
const photo = { data: 'AAAA', cutout: true, position: { x: 0.5, y: 0.5, zoom: 1 } }
beforeEach(() => {
  vi.clearAllMocks()
  core.pgRateLimiter.mockReturnValue({ take })
  take.mockResolvedValue({ allowed: true })
})

test('within the budget, on the count shared with the API', async () => {
  expect(await saveCard(look, photo)).toEqual({ success: true, code: 'cardSaved' })
  expect(core.pgRateLimiter).toHaveBeenCalledWith('db', core.CARD_PHOTO_BUDGET)
  expect(take).toHaveBeenCalledWith('user:u1', expect.any(Number))
  expect(await reportPhoto('slug', 'other')).toMatchObject({ code: 'cardPhotoReported' })
  expect(core.pgRateLimiter).toHaveBeenLastCalledWith('db', core.PHOTO_REPORT_BUDGET)
})

test('over it nothing is decoded, saved or reported', async () => {
  take.mockResolvedValue({ allowed: false })
  expect(await saveCard(look, photo)).toEqual({ success: false, code: 'cardPhotoTooMany' })
  expect(await reportPhoto('slug', 'other')).toEqual({ success: false, code: 'cardReportTooMany' })
  expect(core.setCardPhoto).not.toHaveBeenCalled()
  expect(core.setCardLook).not.toHaveBeenCalled()
  expect(core.reportCardPhoto).not.toHaveBeenCalled()
})

test('design and colour alone are not counted', async () => {
  take.mockResolvedValue({ allowed: false })
  expect(await saveCard(look, null)).toMatchObject({ success: true })
  expect(take).not.toHaveBeenCalled()
})
