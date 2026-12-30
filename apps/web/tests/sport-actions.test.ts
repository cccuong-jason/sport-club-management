import { beforeEach, expect, test, vi } from 'vitest'

const core = vi.hoisted(() => ({ setPlayerSport: vi.fn() }))
const load = vi.hoisted(() => vi.fn())
vi.mock('next-intl/server', () => ({ getLocale: async () => 'vi' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`to ${to}`)
  },
}))
vi.mock('@scm/core', () => core)
vi.mock('@/lib/server/db', () => ({ getDb: async () => 'db' }))
vi.mock('@/lib/server/session', () => ({ requireSession: async () => ({ userId: 'u1' }) }))
vi.mock('@/lib/server/player-sports', () => ({ loadPlayerSports: load }))
const { addSport, removeSport } = await import('@/app/[locale]/(main)/profile/sport-actions')

const written = () => core.setPlayerSport.mock.calls.map(([, , sport, listed]) => [sport, listed])
beforeEach(() => {
  core.setPlayerSport.mockReset()
  load.mockResolvedValue({ main: 'football', sports: [{ sport: 'football' }] })
})

test('one more sport keeps the only one there is', async () => {
  await expect(addSport('tennis')).rejects.toThrow('to /vi/profile?sport=tennis')
  expect(written()).toEqual([
    ['football', true],
    ['tennis', true],
  ])
})

test('taking one off writes that one alone; an unknown one writes nothing', async () => {
  await expect(removeSport('tennis')).rejects.toThrow('to /vi/profile')
  expect(written()).toEqual([['tennis', false]])
  await expect(addSport('chess')).rejects.toThrow(/profile$/)
  expect(written()).toHaveLength(1)
})
