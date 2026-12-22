import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/server/db', () => ({ getDb: async () => ({}) }))
vi.mock('@/lib/server/session', () => ({
  requireClub: async () => ({
    ctx: { clubId: 'active', userId: 'u1', role: 'admin' },
    session: {
      userId: 'u1',
      memberships: [
        { clubId: 'active', role: 'admin', status: 'active' },
        { clubId: 'second', role: 'member', status: 'active' },
        { clubId: 'waiting', role: 'member', status: 'pending_approval' },
      ],
    },
  }),
}))

import { clubAction } from '@/lib/server/action'

const body = vi.fn(async (_db: unknown, ctx: unknown) => ctx)
const run = (clubId?: string) => clubAction(body, { success: 'attendanceUpdated' }, clubId)

describe('clubAction with a club', () => {
  beforeEach(() => body.mockClear())

  test('the active club by default', async () => {
    expect((await run()).success).toBe(true)
    expect(body.mock.calls[0]![1]).toEqual({ clubId: 'active', userId: 'u1', role: 'admin' })
  })

  test("another club of the caller, with the caller's role there", async () => {
    expect((await run('second')).success).toBe(true)
    expect(body.mock.calls[0]![1]).toEqual({ clubId: 'second', userId: 'u1', role: 'member' })
  })

  test('a club the caller is not an active member of is not found, and nothing runs', async () => {
    for (const id of ['waiting', 'stranger', '']) {
      expect(await run(id)).toMatchObject({ success: false, code: 'notFound' })
    }
    expect(body).not.toHaveBeenCalled()
  })
})
