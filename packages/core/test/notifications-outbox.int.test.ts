/**
 * Domain events end to end on PGlite with the real migrations and RLS:
 * match/venue state changes write outbox rows in their own transaction, the
 * dispatcher turns them into notifications, deliveries and reminders exactly
 * once (replays, concurrent dispatchers), and reminders fire or become no-ops.
 */
import type { MatchPostInput } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import {
  notificationDeliveries,
  scheduledReminders,
  venueFollows,
} from '../src/db/notification-schema'
import { domainEvents, outboxPending } from '../src/db/outbox-schema'
import { notifications, users } from '../src/db/schema'
import * as m from '../src/matches/repository'
import {
  dispatchOutbox,
  fireDueReminders,
  fireReminder,
  outboxStats,
  publishEvent,
  REMINDER_TIMING,
  upcomingReminders,
  monotonicUuidv7 as uuidv7,
  withNotifier,
} from '../src/notifications'
import { publishVenueStatusChanged } from '../src/notifications/producers/venues'
import { withVenueWriter } from '../src/venue-truth/repository/tx'
import { NO_PRIVILEGE, pgErrorCode } from './helpers/pg'
import {
  createTestDb,
  ctxOf,
  seedClub,
  seedMember,
  seedUser,
  seedVenue,
  type TestDb,
} from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-03-01T03:00:00Z') // 10:00 in Ho Chi Minh City
const at = (hours: number) => new Date(T0.getTime() + hours * H)
const KICKOFF_H = 120

type Club = { id: string; admin: string; member: string; pending: string }
let host: Club
let guest: Club
let third: Club
const VENUE_ID = '7d0c4bde-3f2a-4c55-9a51-222222222222'

async function club(name: string): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  const member = await seedUser(t, `${name}Player`, { verifiedPhone: false })
  const pending = await seedUser(t, `${name}Pending`, { verifiedPhone: false })
  const id = await seedClub(t, `${name} FC`, admin)
  await seedMember(t, id, member)
  await seedMember(t, id, pending, 'pending_approval')
  return { id, admin, member, pending }
}
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')

const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueId: VENUE_ID,
  venueName: 'Pitch 7',
  startsAt: at(KICKOFF_H).toISOString(),
  endsAt: at(KICKOFF_H + 1.5).toISOString(),
  pitchType: 'seven_a_side',
  levelMin: 2,
  levelMax: 3,
  feeSplit: 'split_even',
  pitchFee: 600_000,
  depositAmount: 200_000,
  lateCancelHours: 24,
  visibility: 'unlisted',
  ...over,
})

async function acceptedMatch(over: Partial<MatchPostInput> = {}, acceptAt = at(1)) {
  const draft = await m.createMatchPost(t.db, admin(host), post(over), at(0))
  await m.openMatchPost(t.db, admin(host), draft.id, at(0))
  return m.acceptMatchPost(t.db, admin(guest), draft.shareToken, acceptAt)
}

const eventsFor = (subjectId: string) =>
  t.raw.select().from(domainEvents).where(eq(domainEvents.subjectId, subjectId))

const notificationsOf = (eventId: string) =>
  t.raw.select().from(notifications).where(eq(notifications.eventId, eventId))

/** Drains the outbox (as the worker does) at a given time. */
const drain = (now: Date) => dispatchOutbox(t.db, { now, limit: 1000 })

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host')
  guest = await club('Guest')
  third = await club('Third')
  await seedVenue(t, VENUE_ID, 'Pitch 7')
  await m.setPaymentAccount(t.db, admin(host), {
    bankBin: '970436',
    accountNumber: '0011001234567',
    accountName: 'NGUYEN VAN HOST',
  })
  await m.setPaymentAccount(t.db, admin(guest), {
    bankBin: '970416',
    accountNumber: '257678859',
    accountName: 'TRAN THI GUEST',
  })
  // Everyone but the host's player can be reached (phone on file): the admins were seeded
  // with a verified number (committing to a deposit needs one, ADR 0041).
  await t.raw.update(users).set({ phoneNumber: '0912345678' }).where(eq(users.id, guest.member))
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  // Each test starts with an empty queue (earlier tests' events stay as history).
  await drain(at(0))
})

describe('publishing in the producer transaction', () => {
  test('accepting a match writes one event and queues it for the notifications consumer', async () => {
    const g = await acceptedMatch()
    const events = await eventsFor(g.id)
    expect(events).toHaveLength(1)
    const [e] = events
    expect(e).toMatchObject({
      code: 'match.accepted',
      subjectType: 'match',
      dedupeKey: `match.accepted:${g.id}`,
      actorUserId: guest.admin,
    })
    expect(e!.audienceClubIds.sort()).toEqual([host.id, guest.id].sort())
    expect(e!.params).toMatchObject({
      matchId: g.id,
      hostClubId: host.id,
      guestClubId: guest.id,
      venueId: VENUE_ID,
    })
    // Only the guest holds a deposit (ADR 0026, Art. 328).
    expect((e!.params as { depositPayerClubIds: string[] }).depositPayerClubIds).toEqual([guest.id])
    const pending = await t.raw.select().from(outboxPending).where(eq(outboxPending.eventId, e!.id))
    expect(pending).toEqual([expect.objectContaining({ consumer: 'notifications', attempts: 0 })])
  })

  test('a refused second accept adds no event', async () => {
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), draft.id, at(0))
    await m.acceptMatchPost(t.db, admin(guest), draft.shareToken, at(1))
    await expect(
      m.acceptMatchPost(t.db, admin(third), draft.shareToken, at(1)),
    ).rejects.toBeTruthy()
    expect(await eventsFor(draft.id)).toHaveLength(1)
  })

  test('cancelling a post nobody accepted publishes nothing (there is no one to tell)', async () => {
    const draft = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.cancelMatch(t.db, admin(host), draft.id, at(0))
    const open = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), open.id, at(0))
    await m.cancelMatch(t.db, admin(host), open.id, at(1))
    expect(await eventsFor(draft.id)).toEqual([])
    expect(await eventsFor(open.id)).toEqual([])
  })

  test('an event published inside a transaction that rolls back never exists', async () => {
    const matchId = uuidv7()
    await expect(
      withClub(t.db, admin(host), async (tx) => {
        await publishEvent(tx, {
          code: 'match.starting_soon',
          params: {
            matchId,
            hostClubId: host.id,
            guestClubId: guest.id,
            venueName: 'Pitch 7',
            startsAt: at(5).toISOString(),
            endsAt: at(6).toISOString(),
          },
          audienceClubIds: [host.id, guest.id],
          subject: { type: 'match', id: matchId },
          dedupeKey: `test:${matchId}`,
          occurredAt: at(1),
        })
        throw new Error('rollback')
      }),
    ).rejects.toThrow('rollback')
    expect(await eventsFor(matchId)).toHaveLength(0)
  })

  test('the same dedupe key twice is one event', async () => {
    const matchId = uuidv7()
    const ev = {
      code: 'match.starting_soon' as const,
      params: {
        matchId,
        hostClubId: host.id,
        guestClubId: guest.id,
        venueName: 'Pitch 7',
        startsAt: at(5).toISOString(),
        endsAt: at(6).toISOString(),
      },
      audienceClubIds: [host.id, guest.id],
      subject: { type: 'match' as const, id: matchId },
      dedupeKey: `test:${matchId}`,
      occurredAt: at(1),
    }
    await withClub(t.db, admin(host), (tx) => publishEvent(tx, ev))
    await withClub(t.db, admin(guest), (tx) => publishEvent(tx, ev))
    expect(await eventsFor(matchId)).toHaveLength(1)
  })

  test('params that do not match the code are refused before anything is written', async () => {
    await expect(
      withClub(t.db, admin(host), (tx) =>
        publishEvent(tx, {
          code: 'match.starting_soon',
          params: { matchId: 'nope' } as never,
          audienceClubIds: [host.id],
          subject: { type: 'match', id: uuidv7() },
          dedupeKey: 'bad',
          occurredAt: at(1),
        }),
      ),
    ).rejects.toThrow()
  })
})

describe('outbox access rules (RLS and grants)', () => {
  const matchEvent = (audience: string[]) => {
    const matchId = uuidv7()
    return {
      code: 'match.starting_soon' as const,
      params: {
        matchId,
        hostClubId: host.id,
        guestClubId: guest.id,
        venueName: 'Pitch 7',
        startsAt: at(5).toISOString(),
        endsAt: at(6).toISOString(),
      },
      audienceClubIds: audience,
      subject: { type: 'match' as const, id: matchId },
      dedupeKey: `rls:${matchId}`,
      occurredAt: at(1),
    }
  }

  test('a club cannot publish an event about other clubs only', async () => {
    // Row-level security refuses the row (insufficient_privilege, "violates row-level security").
    expect(
      await pgErrorCode(
        withClub(t.db, admin(third), (tx) => publishEvent(tx, matchEvent([host.id, guest.id]))),
      ),
    ).toBe(NO_PRIVILEGE)
  })

  test('the app role can neither read the outbox nor the worker tables', async () => {
    for (const table of [
      'domain_events',
      'outbox_pending',
      'notification_deliveries',
      'notification_delivery_attempts',
      'scheduled_reminders',
      'notification_rate_windows',
    ]) {
      expect(
        await pgErrorCode(
          withClub(t.db, admin(host), (tx) => tx.execute(sql.raw(`select count(*) from ${table}`))),
        ),
        table,
      ).toBe(NO_PRIVILEGE)
    }
  })

  test('the app role cannot change or delete events', async () => {
    expect(
      await pgErrorCode(
        withClub(t.db, admin(host), (tx) =>
          tx.execute(sql`update domain_events set code = 'match.expired'`),
        ),
      ),
    ).toBe(NO_PRIVILEGE)
    expect(
      await pgErrorCode(
        withClub(t.db, admin(host), (tx) => tx.execute(sql`delete from domain_events`)),
      ),
    ).toBe(NO_PRIVILEGE)
  })

  test('events and attempts are append-only for the worker too', async () => {
    expect(
      await pgErrorCode(
        withNotifier(t.db, (tx) =>
          tx.execute(sql`update domain_events set code = 'match.expired'`),
        ),
      ),
    ).toBe(NO_PRIVILEGE)
    expect(
      await pgErrorCode(withNotifier(t.db, (tx) => tx.execute(sql`delete from domain_events`))),
    ).toBe(NO_PRIVILEGE)
    expect(
      await pgErrorCode(
        withNotifier(t.db, (tx) =>
          tx.execute(sql`update notification_delivery_attempts set outcome = 'sent'`),
        ),
      ),
    ).toBe(NO_PRIVILEGE)
  })

  test('the venue writer publishes venue events only, with no audience', async () => {
    const actor = { kind: 'service' as const, id: 'test' }
    expect(
      await pgErrorCode(withVenueWriter(t.db, actor, (tx) => publishEvent(tx, matchEvent([])))),
    ).toBe(NO_PRIVILEGE)
    await withVenueWriter(t.db, actor, (tx) =>
      publishVenueStatusChanged(tx, VENUE_ID, 'Pitch 7', 'verified', 'verified', at(1)),
    )
    // from === to publishes nothing
    expect(
      await t.raw.select().from(domainEvents).where(eq(domainEvents.subjectId, VENUE_ID)),
    ).toHaveLength(0)
  })

  test('the worker sees only the user columns it needs', async () => {
    expect(
      await pgErrorCode(
        withNotifier(t.db, (tx) => tx.execute(sql`select name from users limit 1`)),
      ),
    ).toBe(NO_PRIVILEGE)
    await withNotifier(t.db, (tx) => tx.execute(sql`select id, email, phone_number from users`))
  })
})

describe('dispatching an accepted match', () => {
  test('both clubs hear about it; the actor and pending members do not', async () => {
    const g = await acceptedMatch()
    const r = await drain(at(1))
    expect(r.events).toBe(1)
    const [e] = await eventsFor(g.id)
    const ns = await notificationsOf(e!.id)
    const who = ns.map((n) => `${n.clubId}/${n.recipientId}`).sort()
    expect(who).toEqual(
      [
        `${host.id}/${host.admin}`,
        `${host.id}/${host.member}`,
        `${guest.id}/${guest.member}`,
      ].sort(),
    )
    for (const n of ns) {
      expect(n).toMatchObject({ messageKey: 'matchAccepted', category: 'matches', type: 'success' })
      expect(n.params).toMatchObject({
        matchId: g.id,
        venue: 'Pitch 7',
        opponent: n.clubId === host.id ? 'Guest FC' : 'Host FC',
        depositDue: n.clubId === guest.id ? 1 : 0,
      })
    }
    // Push needs a subscription, email is off by default, and an acceptance is not critical,
    // so it never goes by SMS (ADR 0030): the inbox only.
    const ds = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(
        sql`${notificationDeliveries.notificationId} in (select id from notifications where event_id = ${e!.id})`,
      )
    expect(ds).toEqual([])
    for (const d of ds) {
      expect(d.status).toBe('pending')
      expect(d.notBefore.toISOString()).toBe(at(1).toISOString()) // 11:00 local, not quiet hours
      expect(d.expiresAt?.toISOString()).toBe(at(KICKOFF_H).toISOString())
    }
  })

  test('reminders are scheduled for the deposit payer, kick-off and the result', async () => {
    const g = await acceptedMatch()
    const r = await drain(at(1))
    const rows = await t.raw
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.subjectId, g.id))
    expect(rows.map((x) => `${x.kind}/${x.clubId ?? '-'}`).sort()).toEqual(
      [
        `deposit_due/${guest.id}`,
        'attendance_24h/-',
        'match_starting/-',
        'result_confirmation/-',
      ].sort(),
    )
    expect(r.remindersScheduled).toHaveLength(4)
    const due = new Date(g.depositDueAt!)
    const deposit = rows.find((x) => x.kind === 'deposit_due')!
    expect(deposit.fireAt.getTime()).toBe(due.getTime() - REMINDER_TIMING.depositDueLeadMs)
    const starting = rows.find((x) => x.kind === 'match_starting')!
    expect(starting.fireAt.getTime()).toBe(
      at(KICKOFF_H).getTime() - REMINDER_TIMING.matchStartingLeadMs,
    )
    expect(
      (await upcomingReminders(t.db, at(KICKOFF_H + 100))).filter((x) =>
        rows.some((y) => y.id === x.id),
      ),
    ).toHaveLength(4)
  })

  test('a replayed outbox row adds nothing (idempotent consumer)', async () => {
    const g = await acceptedMatch()
    await drain(at(1))
    const [e] = await eventsFor(g.id)
    const before = (await notificationsOf(e!.id)).length
    const deliveriesBefore = await t.raw
      .select({ n: sql<number>`count(*)::int` })
      .from(notificationDeliveries)
    // At-least-once: the same event comes round again.
    await t.raw.insert(outboxPending).values({ consumer: 'notifications', eventId: e!.id })
    const r = await drain(at(2))
    expect(r.events).toBe(1)
    expect(r.notifications).toBe(0)
    expect(r.deliveries).toBe(0)
    expect(r.remindersScheduled).toHaveLength(0)
    expect(await notificationsOf(e!.id)).toHaveLength(before)
    expect(
      await t.raw.select({ n: sql<number>`count(*)::int` }).from(notificationDeliveries),
    ).toEqual(deliveriesBefore)
  })

  test('two dispatchers at once process every event exactly once', async () => {
    const a = await acceptedMatch()
    const b = await acceptedMatch()
    const [r1, r2] = await Promise.all([drain(at(1)), drain(at(1))])
    expect(r1.events + r2.events).toBe(2)
    for (const g of [a, b]) {
      const [e] = await eventsFor(g.id)
      expect(await notificationsOf(e!.id)).toHaveLength(3)
    }
  })

  test('an accept close to kick-off schedules only the reminders still ahead', async () => {
    // Accepted 4 h before kick-off: the 3 h reminder is ahead, the deposit lead time is not.
    const g = await acceptedMatch({}, at(KICKOFF_H - 4))
    await drain(at(KICKOFF_H - 4))
    const kinds = (
      await t.raw.select().from(scheduledReminders).where(eq(scheduledReminders.subjectId, g.id))
    ).map((x) => x.kind)
    expect(kinds.sort()).toEqual(['match_starting', 'result_confirmation'])
  })
})

describe('later match events', () => {
  test('a paid deposit tells the other admin (payer key) and cancels the payer’s reminder', async () => {
    const g = await acceptedMatch()
    await drain(at(1))
    const toHost = g.deposits.find((d) => d.payeeClubId === host.id)!
    await m.confirmDepositReceived(t.db, admin(host), g.id, toHost.id, at(2))
    await drain(at(2))
    const e = (await eventsFor(g.id)).find((x) => x.code === 'match.deposit_paid')!
    const ns = await notificationsOf(e.id)
    // The host admin confirmed it: only the guest admin is told.
    expect(ns.map((n) => [n.recipientId, n.messageKey])).toEqual([
      [guest.admin, 'matchDepositConfirmed'],
    ])
    const reminders = await t.raw
      .select()
      .from(scheduledReminders)
      .where(
        and(eq(scheduledReminders.subjectId, g.id), eq(scheduledReminders.kind, 'deposit_due')),
      )
    expect(Object.fromEntries(reminders.map((r) => [r.clubId, r.status]))).toEqual({
      [guest.id]: 'cancelled',
    })
  })

  test('a cancellation cancels every reminder; close to kick-off it ignores quiet hours', async () => {
    // No deposit, so the match is confirmed and stays so until kick-off.
    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    const night = new Date('2027-03-05T16:30:00Z') // 23:30 local, kick-off 10:00 next day
    const cancelled = await m.cancelMatch(t.db, admin(guest), g.id, night)
    expect(cancelled.status).toBe('cancelled_by_guest')
    await drain(night)
    const rs = await t.raw
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.subjectId, g.id))
    expect(rs.every((r) => r.status === 'cancelled')).toBe(true)
    const e = (await eventsFor(g.id)).find((x) => x.code === 'match.cancelled')!
    expect(e.params).toMatchObject({ cancelledByClubId: guest.id, lateCancel: true })
    const ds = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(
        sql`${notificationDeliveries.notificationId} in (select id from notifications where event_id = ${e.id})`,
      )
    expect(ds.length).toBeGreaterThan(0)
    // Kick-off is 10.5 h away: within 12 h, so it goes out now despite quiet hours.
    for (const d of ds) {
      expect(d.timeCritical).toBe(true)
      expect(d.notBefore.toISOString()).toBe(night.toISOString())
    }
  })

  test('result confirmed: everyone hears the score from their side', async () => {
    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    const end = at(KICKOFF_H + 2)
    await m.reportMatchResult(
      t.db,
      admin(host),
      g.id,
      { outcome: 'played', hostScore: 3, guestScore: 1 },
      end,
    )
    await m.confirmMatchResult(t.db, admin(guest), g.id, end)
    await drain(end)
    const e = (await eventsFor(g.id)).find((x) => x.code === 'match.result_confirmed')!
    const ns = await notificationsOf(e.id)
    const hostView = ns.find((n) => n.recipientId === host.admin)!
    expect(hostView.params).toMatchObject({ ourScore: 3, theirScore: 1, absentSide: '' })
    expect(ns.find((n) => n.recipientId === guest.member)!.params).toMatchObject({
      ourScore: 1,
      theirScore: 3,
    })
    expect(ns.some((n) => n.recipientId === guest.admin)).toBe(false) // the actor
    const rs = await t.raw
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.subjectId, g.id))
    expect(rs.every((r) => r.status !== 'scheduled')).toBe(true)
  })
})

describe('reminders', () => {
  test('a due reminder fires once, through the outbox, to the payer’s admins only', async () => {
    const g = await acceptedMatch()
    await drain(at(1))
    const [r] = await t.raw
      .select()
      .from(scheduledReminders)
      .where(
        and(
          eq(scheduledReminders.subjectId, g.id),
          eq(scheduledReminders.kind, 'deposit_due'),
          eq(scheduledReminders.clubId, guest.id),
        ),
      )
    const [first, second] = await Promise.all([
      fireReminder(t.db, r!.id, r!.fireAt),
      fireReminder(t.db, r!.id, r!.fireAt),
    ])
    expect([first, second].sort()).toEqual(['fired', 'not_scheduled'])
    await drain(r!.fireAt)
    const e = (await eventsFor(g.id)).find((x) => x.code === 'match.deposit_due_soon')!
    expect(e.dedupeKey).toBe(`reminder:${r!.id}`)
    const ns = await notificationsOf(e.id)
    expect(ns.map((n) => n.recipientId)).toEqual([guest.admin])
    expect(ns[0]!.messageKey).toBe('matchDepositDueSoon')
    const [d] = await t.raw
      .select()
      .from(notificationDeliveries)
      .where(eq(notificationDeliveries.notificationId, ns[0]!.id))
    expect(d!.timeCritical).toBe(true)
  })

  /** Fires a match's reminder at its time and returns the event's notifications. */
  const remind = async (
    matchId: string,
    kind: 'attendance_24h' | 'match_starting' | 'result_confirmation',
  ) => {
    const [r] = await t.raw
      .select()
      .from(scheduledReminders)
      .where(and(eq(scheduledReminders.subjectId, matchId), eq(scheduledReminders.kind, kind)))
    expect(await fireReminder(t.db, r!.id, r!.fireAt)).toBe('fired')
    await drain(r!.fireAt)
    const [e] = await t.raw
      .select()
      .from(domainEvents)
      .where(eq(domainEvents.dedupeKey, `reminder:${r!.id}`))
    return notificationsOf(e!.id)
  }
  const player = (c: Club) => ctxOf(c.id, c.member, 'member')
  const keys = (ns: { recipientId: string; messageKey: string }[]) =>
    Object.fromEntries(ns.map((n) => [n.recipientId, n.messageKey]))

  test('the attendance reminder asks only who has not answered, once the match is confirmed', async () => {
    // Still waiting for the deposit: nobody can answer, so nobody is asked.
    const unpaid = await acceptedMatch()
    await drain(at(1))
    expect(await remind(unpaid.id, 'attendance_24h')).toEqual([])

    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    await m.setMyMatchAttendance(t.db, player(host), g.id, { state: 'going' }, at(2))
    await m.setMyMatchAttendance(t.db, admin(guest), g.id, { state: 'absent' }, at(2))
    expect(keys(await remind(g.id, 'attendance_24h'))).toEqual({
      [host.admin]: 'matchAttendanceReminder',
      [guest.member]: 'matchAttendanceReminder',
    })
  })

  test('3 h before: one message each, by answer; absent members get none', async () => {
    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    await m.setMyMatchAttendance(t.db, player(host), g.id, { state: 'going' }, at(2))
    await m.setMyMatchAttendance(t.db, admin(guest), g.id, { state: 'absent' }, at(2))
    // A withdrawn answer is no answer.
    await m.setMyMatchAttendance(t.db, player(guest), g.id, { state: 'absent' }, at(2))
    await m.setMyMatchAttendance(t.db, player(guest), g.id, { state: 'pending' }, at(3))
    const ns = await remind(g.id, 'match_starting')
    expect(ns).toHaveLength(3)
    expect(keys(ns)).toEqual({
      [host.member]: 'matchStartingSoon',
      [host.admin]: 'matchStartingSoonUnanswered',
      [guest.member]: 'matchStartingSoonUnanswered',
    })
  })

  test('a cancellation still reaches a member who answered absent', async () => {
    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    await m.setMyMatchAttendance(t.db, player(guest), g.id, { state: 'absent' }, at(2))
    await m.cancelMatch(t.db, admin(host), g.id, at(3))
    await drain(at(3))
    const e = (await eventsFor(g.id)).find((x) => x.code === 'match.cancelled')!
    expect((await notificationsOf(e.id)).map((n) => n.recipientId)).toContain(guest.member)
  })

  test('an absent captain keeps the captain duties: confirming the result and disputes', async () => {
    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    await m.setMyMatchAttendance(t.db, admin(guest), g.id, { state: 'absent' }, at(2))
    const admins = [host.admin, guest.admin].sort()
    const heard = (ns: { recipientId: string }[]) => ns.map((n) => n.recipientId).sort()

    expect(heard(await remind(g.id, 'match_starting'))).not.toContain(guest.admin)
    expect(heard(await remind(g.id, 'result_confirmation'))).toEqual(admins)

    const parties = {
      matchId: g.id,
      hostClubId: host.id,
      guestClubId: guest.id,
      venueName: 'Pitch 7',
      startsAt: at(KICKOFF_H).toISOString(),
      endsAt: at(KICKOFF_H + 1.5).toISOString(),
    }
    const base = {
      audienceClubIds: [host.id, guest.id],
      subject: { type: 'match' as const, id: g.id },
      occurredAt: at(KICKOFF_H + 5),
      actorUserId: null,
    }
    const disputeId = uuidv7()
    await withClub(t.db, admin(host), async (tx) => {
      await publishEvent(tx, {
        ...base,
        code: 'match.result_dispute_decided',
        params: {
          ...parties,
          disputeId,
          round: 1,
          verdict: 'result',
          outcome: 'played',
          hostScore: 1,
          guestScore: 0,
          reason: 'checkin_evidence',
          appealClosesAt: at(KICKOFF_H + 77).toISOString(),
        },
        dedupeKey: `test:decided:${g.id}`,
      })
      await publishEvent(tx, {
        ...base,
        code: 'match.result_dispute_appealed',
        params: { ...parties, disputeId, appealedByClubId: host.id, reason: 'new_evidence' },
        dedupeKey: `test:appealed:${g.id}`,
      })
    })
    await drain(at(KICKOFF_H + 5))
    const events = await eventsFor(g.id)
    for (const code of ['match.result_dispute_decided', 'match.result_dispute_appealed']) {
      const e = events.find((x) => x.code === code)!
      expect(heard(await notificationsOf(e.id)), code).toEqual(admins)
    }
  })

  test('a 3 h attendance reminder scheduled before the merge is skipped', async () => {
    const g = await acceptedMatch({ depositAmount: 0 })
    await drain(at(1))
    const [starting] = await t.raw
      .select()
      .from(scheduledReminders)
      .where(
        and(eq(scheduledReminders.subjectId, g.id), eq(scheduledReminders.kind, 'match_starting')),
      )
    const id = uuidv7()
    await t.raw.insert(scheduledReminders).values({
      ...starting!,
      id,
      kind: 'attendance_3h',
      eventCode: 'match.attendance_reminder',
      params: { ...starting!.params, hoursBefore: 3 },
      dedupeKey: `attendance_3h:${g.id}`,
    })
    expect(await fireReminder(t.db, id, starting!.fireAt)).toBe('skipped')
    expect((await eventsFor(g.id)).map((e) => e.code)).toEqual(['match.accepted'])
  })

  test('a cancelled reminder is a no-op when its job runs', async () => {
    const g = await acceptedMatch()
    await drain(at(1))
    await m.cancelMatch(t.db, admin(host), g.id, at(2))
    await drain(at(2))
    const rs = await t.raw
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.subjectId, g.id))
    for (const r of rs) expect(await fireReminder(t.db, r.id, r.fireAt)).toBe('not_scheduled')
    expect((await eventsFor(g.id)).map((e) => e.code).sort()).toEqual([
      'match.accepted',
      'match.cancelled',
    ])
  })

  test('a reminder whose job ran late (after its due time) is skipped', async () => {
    const g = await acceptedMatch()
    await drain(at(1))
    const [r] = await t.raw
      .select()
      .from(scheduledReminders)
      .where(
        and(eq(scheduledReminders.subjectId, g.id), eq(scheduledReminders.kind, 'match_starting')),
      )
    expect(await fireReminder(t.db, r!.id, r!.dueAt)).toBe('skipped')
    const [after] = await t.raw
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.id, r!.id))
    expect(after!.status).toBe('skipped')
    expect(await fireReminder(t.db, uuidv7(), at(1))).toBe('not_found')
  })

  test('the sweeper fires what is due and leaves the rest', async () => {
    const g = await acceptedMatch()
    await drain(at(1))
    const kickoffReminderAt = new Date(
      at(KICKOFF_H).getTime() - REMINDER_TIMING.matchStartingLeadMs,
    )
    const swept = await fireDueReminders(t.db, kickoffReminderAt)
    expect(swept.fired).toBeGreaterThanOrEqual(1)
    const rs = await t.raw
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.subjectId, g.id))
    expect(rs.find((r) => r.kind === 'match_starting')!.status).toBe('fired')
    expect(rs.find((r) => r.kind === 'result_confirmation')!.status).toBe('scheduled')
  })
})

describe('venue status changes', () => {
  test('clubs that follow the venue hear about it; others do not', async () => {
    await t.raw.insert(venueFollows).values({ clubId: third.id, venueId: VENUE_ID })
    await withVenueWriter(t.db, { kind: 'service', id: 'test' }, (tx) =>
      publishVenueStatusChanged(tx, VENUE_ID, 'Pitch 7', 'verified', 'possibly_closed', at(3)),
    )
    await drain(at(3))
    const [e] = await t.raw
      .select()
      .from(domainEvents)
      .where(
        and(eq(domainEvents.subjectId, VENUE_ID), eq(domainEvents.code, 'venue.status_changed')),
      )
    const ns = await notificationsOf(e!.id)
    expect(ns.map((n) => n.recipientId).sort()).toEqual([third.admin, third.member].sort())
    for (const n of ns) {
      expect(n).toMatchObject({
        clubId: third.id,
        category: 'venues',
        messageKey: 'venueStatusChanged',
      })
      expect(n.params).toMatchObject({ from: 'verified', to: 'possibly_closed', venue: 'Pitch 7' })
    }
  })
})

describe('an overdue obligation', () => {
  const overdue = (clubId: string, userId: string, audience: string[]) => ({
    code: 'obligation.overdue' as const,
    params: {
      clubId,
      obligationId: uuidv7(),
      userId,
      amount: 150_000,
      dueAt: at(-24).toISOString(),
    },
    audienceClubIds: audience,
    subject: { type: 'obligation' as const, id: uuidv7() },
    dedupeKey: `test:overdue:${uuidv7()}`,
    occurredAt: at(1),
  })

  test('tells only the member who owes it, in their club', async () => {
    const ev = overdue(host.id, host.member, [host.id])
    await withClub(t.db, admin(host), (tx) => publishEvent(tx, ev))
    await drain(at(1))
    const [e] = await eventsFor(ev.subject.id)
    const ns = await notificationsOf(e!.id)
    expect(ns.map((n) => [n.clubId, n.recipientId, n.messageKey, n.category])).toEqual([
      [host.id, host.member, 'obligationOverdue', 'payments'],
    ])
    expect(ns[0]!.params).toMatchObject({ amount: 150_000 })
  })

  test('a user who is not an active member of that club, or a club outside the audience, gets nothing', async () => {
    const notMember = overdue(host.id, guest.member, [host.id])
    await withClub(t.db, admin(host), (tx) => publishEvent(tx, notMember))
    // Superuser insert: a club named in params but not in the audience.
    const outside = overdue(guest.id, guest.member, [host.id])
    const id = uuidv7()
    await t.raw.insert(domainEvents).values({
      id,
      code: outside.code,
      params: outside.params,
      audienceClubIds: outside.audienceClubIds,
      subjectType: 'obligation',
      subjectId: outside.subject.id,
      dedupeKey: outside.dedupeKey,
      occurredAt: at(1),
    })
    const r = await drain(at(1))
    expect(r.events).toBe(2)
    expect(r.notifications).toBe(0)
  })
})

describe('a broken event', () => {
  test('is retried with backoff, then parked, without blocking the queue', async () => {
    const badId = uuidv7()
    // Written by a superuser, bypassing the publisher's validation.
    await t.raw.insert(domainEvents).values({
      id: badId,
      code: 'match.accepted',
      params: { nonsense: true },
      audienceClubIds: [host.id],
      subjectType: 'match',
      subjectId: uuidv7(),
      dedupeKey: `broken:${badId}`,
      occurredAt: at(1),
    })
    const good = await acceptedMatch()
    const r = await drain(at(1))
    expect(r.failed).toBe(1)
    expect(r.events).toBe(1)
    const [e] = await eventsFor(good.id)
    expect(await notificationsOf(e!.id)).toHaveLength(3)
    const [p] = await t.raw.select().from(outboxPending).where(eq(outboxPending.eventId, badId))
    expect(p).toMatchObject({ attempts: 1, lastErrorCode: 'invalid_params' })
    expect(p!.failedAt).not.toBeNull()
    expect((await outboxStats(t.db, at(1))).parked).toBeGreaterThanOrEqual(1)
  })
})
