import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  acceptMatchPost,
  createMatchPost,
  fakeChannels,
  listNotificationsPage,
  openMatchPost,
  registerPushSubscription,
  schema,
  upcomingReminders,
  venueSchema,
  type ClubContext,
} from '@scm/core'
import { loadEnv } from '../src/env'
import { NOTIFY_QUEUES } from '../src/notify'
import { createRuntime, memoryContentStore, type Runtime } from '../src/runtime'

/*
 * The notification jobs end to end on PGlite with pg-boss: an accepted match
 * goes through the outbox, the dispatch job and the deliver job to a (fake)
 * push channel; its reminders get delayed jobs; a reminder whose job was lost
 * is fired by the sweep.
 */

const H = 3_600_000
// 10:00 in Ho Chi Minh City tomorrow: outside quiet hours, and reminders lie in the future.
const T0 = new Date(Math.ceil(Date.now() / (24 * H)) * 24 * H + 3 * H)
let clock = T0
const VENUE = '7d0c4bde-3f2a-4c55-9a51-555555555555'

let rt: Runtime
let channels: ReturnType<typeof fakeChannels>
let hostAdmin: string
let ctxHost: ClubContext
let ctxGuest: ClubContext

async function seedUser(name: string) {
  const [u] = await rt.db
    .insert(schema.users)
    .values({ name, email: `${name}@example.test`, clerkId: `clerk_${name}` })
    .returning({ id: schema.users.id })
  return u!.id
}

async function seedClub(name: string, adminId: string): Promise<ClubContext> {
  const [c] = await rt.db
    .insert(schema.clubs)
    .values({ name, sport: 'football', inviteCode: `INV${name.toUpperCase()}`, createdBy: adminId })
    .returning({ id: schema.clubs.id })
  await rt.db
    .insert(schema.clubMembers)
    .values({ clubId: c!.id, userId: adminId, role: 'admin', status: 'active' })
  return { clubId: c!.id, userId: adminId, role: 'admin' } as ClubContext
}

async function until<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await probe()
    if (v) return v
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 100))
  }
}

const pushed = () => channels.web_push.sent

beforeAll(async () => {
  channels = fakeChannels()
  rt = await createRuntime(
    loadEnv({
      DATABASE_URL: 'pglite://memory',
      CRAWL_SCHEDULES: 'false',
      NOTIFY_TICK_SECONDS: '1',
    }),
    { blobs: memoryContentStore(), channels, now: () => clock, pollingIntervalSeconds: 1 },
  )
  hostAdmin = await seedUser('hostadmin')
  const guestAdmin = await seedUser('guestadmin')
  ctxHost = await seedClub('Host', hostAdmin)
  ctxGuest = await seedClub('Guest', guestAdmin)
  await rt.db
    .insert(venueSchema.venues)
    .values({ id: VENUE, slug: 'pitch-7', displayName: 'Pitch 7' })
  await registerPushSubscription(
    rt.db,
    { userId: hostAdmin },
    {
      endpoint: 'https://push.example.test/sub/host',
      keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
    },
  )
}, 60_000)

afterAll(async () => {
  await rt?.stop()
})

describe('notification jobs on pg-boss', () => {
  test('an accepted match reaches the other club’s admin by push; reminders get delayed jobs', async () => {
    const kickoff = new Date(T0.getTime() + 48 * H)
    const draft = await createMatchPost(
      rt.db,
      ctxHost,
      {
        venueId: VENUE,
        venueName: 'Pitch 7',
        startsAt: kickoff.toISOString(),
        endsAt: new Date(kickoff.getTime() + 1.5 * H).toISOString(),
        pitchType: 'seven_a_side',
        levelMin: 2,
        levelMax: 3,
        feeSplit: 'split_even',
        pitchFee: 600_000,
        depositAmount: 0,
        lateCancelHours: 24,
        visibility: 'unlisted',
      },
      T0,
    )
    await openMatchPost(rt.db, ctxHost, draft.id, T0)
    await acceptMatchPost(rt.db, ctxGuest, draft.shareToken, T0)

    const sent = await until(async () => pushed().find((m) => m.messageKey === 'matchAccepted'))
    expect(sent.params).toMatchObject({ opponent: 'Guest', venue: 'Pitch 7' })

    const inbox = await listNotificationsPage(rt.db, ctxHost, {})
    expect(inbox.items.map((n) => n.messageKey)).toEqual(['matchAccepted'])

    const jobs = await until(async () => {
      const j = await rt.boss.findJobs(NOTIFY_QUEUES.reminder)
      // Kick-off, the result, and attendance 24 h before (ADR 0056).
      return j.length === 3 ? j : null
    })
    for (const j of jobs) expect(j.startAfter.getTime()).toBeGreaterThan(T0.getTime())
  }, 60_000)

  test('a reminder whose job was lost is fired by the sweep and delivered', async () => {
    const far = new Date(T0.getTime() + 30 * 24 * H)
    // Attendance goes first (24 h before), then kick-off (3 h before).
    const due = await upcomingReminders(rt.db, far)
    const r = due[1]
    expect(r).toBeDefined()
    clock = new Date(r!.fireAt.getTime() + 60_000)
    await rt.boss.send(NOTIFY_QUEUES.sweep, {})
    // Nobody has answered, so the reminder also asks.
    const sent = await until(async () =>
      pushed().find((m) => m.messageKey === 'matchStartingSoonUnanswered'),
    )
    expect(sent.timeCritical).toBe(true)
    const left = (await upcomingReminders(rt.db, far)).map((x) => x.id)
    for (const x of due.slice(0, 2)) expect(left).not.toContain(x.id)
  }, 60_000)
})
