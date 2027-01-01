import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { JobName } from '@scm/contract'
import { fakeChannels, registerDevice, schema, type Database } from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import { NOTIFY_QUEUES, notifyHandlers, startNotifications } from '../src/notify'
import type { JobContext } from '../src/scheduler'

/*
 * The notification handlers and the tick in isolation: a fake queue records what would be
 * sent, so each branch (nothing to do, lease lost, tick errors, reminder outcomes) is seen
 * without pg-boss timing. The end-to-end path is in notify.int.test.ts.
 */

type Worker = (jobs: { data: { reminderId: string } }[]) => Promise<void>

function fakeBoss() {
  const sent: { queue: string; data: unknown }[] = []
  const created: string[] = []
  const workers = new Map<string, Worker>()
  const boss = {
    async getQueue(name: string) {
      return created.includes(name) ? { name } : null
    },
    async createQueue(name: string) {
      created.push(name)
    },
    async work(name: string, _opts: unknown, fn: Worker) {
      workers.set(name, fn)
      return 'worker-id'
    },
    async send(queue: string, data: unknown) {
      sent.push({ queue, data })
      return `job-${sent.length}`
    },
  }
  return { boss: boss as unknown as PgBoss, sent, created, workers }
}

let db: Database
let client: Awaited<ReturnType<typeof openPglite>>['client']
const NOW = new Date('2027-05-01T03:00:00Z')

beforeAll(async () => {
  const opened = await openPglite('pglite://memory')
  db = opened.db
  client = opened.client
  await migratePglite(db)
}, 60_000)

afterAll(async () => {
  await client.close()
})

const ctx = (signal = new AbortController().signal): JobContext => ({
  now: () => NOW,
  signal,
  log: () => {},
})

describe('notify handlers', () => {
  test('nothing to do: zero counters and no follow-up kicks', async () => {
    const kicked: JobName[] = []
    const { boss, sent } = fakeBoss()
    const h = notifyHandlers(db, boss, {
      channels: fakeChannels(),
      kick: async (j) => kicked.push(j),
    })
    expect(await h.notify_dispatch(ctx())).toEqual({
      events: 0,
      notifications: 0,
      deliveries: 0,
      failed: 0,
      armed: 0,
      cancelled: 0,
    })
    expect(await h.notify_deliver(ctx())).toEqual({
      sent: 0,
      retried: 0,
      failed: 0,
      cancelled: 0,
      digested: 0,
      skipped: 0,
      capped: 0,
      rateLimited: 0,
    })
    expect(await h.notify_sweep(ctx())).toEqual({
      fired: 0,
      skipped: 0,
      armed: 0,
      devicesExpired: 0,
    })
    expect(kicked).toEqual([])
    expect(sent).toEqual([])
  })

  test('the sweep deletes devices whose app was not opened for 60 days (ADR 0082)', async () => {
    const [u] = await db
      .insert(schema.users)
      .values({ name: 'Phone', email: 'phone@example.test' })
      .returning({ id: schema.users.id })
    const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000)
    for (const [name, days] of [
      ['old', 61],
      ['used', 59],
    ] as const) {
      const token = `${name}:${'t'.repeat(40)}`
      await registerDevice(
        db,
        { userId: u!.id },
        { platform: 'android', token, locale: 'vi' },
        ago(days),
      )
    }
    const h = notifyHandlers(db, fakeBoss().boss, { kick: async () => {} })
    expect(await h.notify_sweep(ctx())).toMatchObject({ devicesExpired: 1 })
    expect(await h.notify_sweep(ctx())).toMatchObject({ devicesExpired: 0 })
  })

  test('a run whose lease is already lost does no batch', async () => {
    const { boss } = fakeBoss()
    // Default channels (from an empty environment) are enough: nothing is sent.
    const h = notifyHandlers(db, boss, { kick: async () => {} })
    const lost = new AbortController()
    lost.abort()
    expect(await h.notify_dispatch(ctx(lost.signal))).toMatchObject({ events: 0 })
    expect(await h.notify_deliver(ctx(lost.signal))).toMatchObject({ sent: 0 })
  })
})

describe('startNotifications', () => {
  test('creates the reminder queue once; a missing or unknown reminder is a no-op', async () => {
    const { boss, created, workers } = fakeBoss()
    const kicked: JobName[] = []
    const events: Record<string, unknown>[] = []
    const n = await startNotifications(db, boss, {
      kick: async (j) => kicked.push(j),
      tickSeconds: 0,
      log: (e) => events.push(e),
    })
    const work = workers.get(NOTIFY_QUEUES.reminder)!
    // A restart finds the queue and does not create it again.
    await startNotifications(db, boss, { kick: async () => {}, tickSeconds: 0 })
    expect(created).toEqual([NOTIFY_QUEUES.reminder])
    await work([])
    await work([{ data: { reminderId: '01900000-0000-7000-8000-000000000000' } }])
    expect(events).toEqual([{ event: 'notify_reminder', result: expect.any(String) }])
    expect(events[0]!.result).not.toBe('fired')
    expect(kicked).toEqual([])
    n.stop()
  })

  test('the tick kicks dispatch and deliver; a failing kick is logged by name only', async () => {
    vi.useFakeTimers()
    try {
      const { boss } = fakeBoss()
      const kicked: JobName[] = []
      const events: Record<string, unknown>[] = []
      let fail: unknown = null
      const n = await startNotifications(db, boss, {
        kick: async (j) => {
          if (fail) throw fail
          kicked.push(j)
        },
        tickSeconds: 2,
        log: (e) => events.push(e),
      })
      await vi.advanceTimersByTimeAsync(2000)
      expect(kicked).toEqual(['notify_dispatch', 'notify_deliver'])
      fail = new TypeError('connection refused to db.internal:5432')
      await vi.advanceTimersByTimeAsync(2000)
      fail = 'not an error'
      await vi.advanceTimersByTimeAsync(2000)
      expect(events).toEqual([
        { event: 'notify_tick_error', name: 'TypeError' },
        { event: 'notify_tick_error', name: 'unknown' },
      ])
      n.stop()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(kicked).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  test('without a tick there is no timer to stop', async () => {
    const { boss } = fakeBoss()
    const n = await startNotifications(db, boss, { kick: async () => {}, tickSeconds: 0 })
    expect(() => n.stop()).not.toThrow()
  })
})
