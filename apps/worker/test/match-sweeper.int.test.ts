import { PgBoss, fromPglite } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  acceptMatchPost,
  effectiveJobs,
  cancelMatch,
  confirmDepositReceived,
  confirmObligationReceipt,
  createMatchPost,
  getClubMatch,
  getTeamReputation,
  listMatchEvents,
  markObligationPaid,
  MATCH_RULES,
  openObligationDispute,
  openMatchPost,
  reportMatchResult,
  resolveObligationDispute,
  schema,
  setPaymentAccount,
  type ClubContext,
  type Database,
  type SweepItem,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import {
  createMatchQueues,
  createMatchSweeper,
  MATCH_QUEUES,
  registerMatchSweeper,
  sweepKey,
  type MatchQueueName,
} from '../src/match-sweeper'
import { createScheduler, JOB_QUEUES } from '../src/scheduler'

/*
 * The deadline sweeper on PGlite with a fake clock. Each deadline is checked
 * one millisecond before (nothing due), at the exact instant (one event) and
 * again (a retry or a second scan: nothing). The last test runs a scan and the
 * item jobs through real pg-boss queues on the same embedded database.
 */

const H = 3_600_000
const MS = 1
const T0 = new Date('2027-09-01T00:00:00Z')
const at = (hours: number, ms = 0) => new Date(T0.getTime() + hours * H + ms)
const KICKOFF = 100

let db: Database
let client: Awaited<ReturnType<typeof openPglite>>['client']
let clock = T0
const enqueued: Array<{ queue: MatchQueueName; data: SweepItem; key: string }> = []
const keys = new Set<string>()
const logs: Array<Record<string, unknown>> = []

const sweeper = () =>
  createMatchSweeper({
    db,
    now: () => clock,
    log: (e) => logs.push(e),
    // Same semantics as the exclusive pg-boss policy: one pending job per key.
    enqueue: async (queue, data, key) => {
      if (keys.has(key)) return false
      keys.add(key)
      enqueued.push({ queue, data, key })
      return true
    },
  })

/** Scans, then runs every job the scan enqueued (like the queue workers would). */
async function tick(now: Date) {
  clock = now
  enqueued.length = 0
  const s = sweeper()
  const scan = await s.scan()
  const outcomes = []
  for (const job of [...enqueued]) {
    outcomes.push(await s.handle(job.data))
    keys.delete(job.key)
  }
  return { scan, outcomes, events: outcomes.map((o) => o.event).filter(Boolean) }
}

type Club = { id: string; admin: string }
let host: Club
let guest: Club
const ctx = (c: Club): ClubContext => ({ clubId: c.id, userId: c.admin, role: 'admin' })

let phoneSeq = 0

async function seedClub(name: string, account: string): Promise<Club> {
  const [admin] = await db
    .insert(schema.users)
    // Admins commit to deposits, which needs a verified phone (ADR 0041).
    .values({
      name: `${name} admin`,
      email: `${name}@example.test`,
      phoneNumber: `+8490${String(++phoneSeq).padStart(7, '0')}`,
      phoneVerifiedAt: new Date(0),
    })
    .returning({ id: schema.users.id })
  const [club] = await db
    .insert(schema.clubs)
    .values({
      name: `${name} FC`,
      sport: 'football',
      inviteCode: `INV${name}`,
      createdBy: admin!.id,
    })
    .returning({ id: schema.clubs.id })
  await db
    .insert(schema.clubMembers)
    .values({ clubId: club!.id, userId: admin!.id, role: 'admin', status: 'active' })
  const c = { id: club!.id, admin: admin!.id }
  await setPaymentAccount(db, ctx(c), {
    bankBin: '970436',
    accountNumber: account,
    accountName: `${name.toUpperCase()} ADMIN`,
  })
  return c
}

const post = (depositAmount = 300_000) => ({
  venueName: 'Pitch 9',
  startsAt: at(KICKOFF).toISOString(),
  endsAt: at(KICKOFF + 1.5).toISOString(),
  pitchType: 'seven_a_side' as const,
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even' as const,
  depositAmount,
})

async function openPost(depositAmount = 300_000) {
  const d = await createMatchPost(db, ctx(host), post(depositAmount), at(0))
  await openMatchPost(db, ctx(host), d.id, at(0))
  return d
}

async function confirmed() {
  const d = await openPost()
  const g = await acceptMatchPost(db, ctx(guest), d.shareToken, at(1))
  await confirmDepositReceived(db, ctx(host), d.id, g.deposits[0]!.id, at(2))
  return d.id
}

beforeAll(async () => {
  const opened = await openPglite('pglite://memory')
  db = opened.db
  client = opened.client
  await migratePglite(db)
  host = await seedClub('host', '11112222')
  guest = await seedClub('guest', '33334444')
}, 60_000)

afterAll(async () => {
  await client.close()
})

describe('deadline sweeper with a fake clock', () => {
  test('acceptance closes 3 h before kick-off (exactly), once', async () => {
    const d = await openPost()
    const acceptBy = at(KICKOFF - MATCH_RULES.acceptCutoffBeforeStartHours)
    const before = await tick(new Date(acceptBy.getTime() - MS))
    expect(before.outcomes.map((o) => o.item.id)).not.toContain(d.id)

    const due = await tick(acceptBy)
    const mine = due.outcomes.filter((o) => o.item.id === d.id)
    expect(mine).toEqual([
      {
        item: { kind: 'close_acceptance', id: d.id, clubId: host.id },
        event: 'match_acceptance_closed',
      },
    ])
    expect((await getClubMatch(db, ctx(host), d.id, acceptBy)).status).toBe('expired')
    // A retry of the same job, and the next scan: nothing more.
    expect(
      await sweeper().handle({ kind: 'close_acceptance', id: d.id, clubId: host.id }),
    ).toMatchObject({ event: null })
    expect((await tick(acceptBy)).outcomes.map((o) => o.item.id)).not.toContain(d.id)
    const events = await listMatchEvents(db, ctx(host), d.id)
    expect(events.map((e) => [e.code, e.actor])).toEqual([['match_acceptance_closed', 'system']])
  })

  test('an unpaid deposit expires the match at its due time (24 h after acceptance)', async () => {
    const d = await openPost()
    await acceptMatchPost(db, ctx(guest), d.shareToken, at(1))
    const dueAt = at(1 + MATCH_RULES.depositWindowHours)
    expect(
      (await tick(new Date(dueAt.getTime() - MS))).outcomes.map((o) => o.item.id),
    ).not.toContain(d.id)
    const due = await tick(dueAt)
    expect(due.outcomes.find((o) => o.item.id === d.id)).toMatchObject({
      item: { kind: 'expire_unpaid_deposit' },
      event: 'match_deposit_expired',
    })
    const view = await getClubMatch(db, ctx(guest), d.id, dueAt)
    expect(view.status).toBe('expired')
    expect(view.deposits[0]!.status).toBe('waived')
    expect(view.obligations).toEqual([]) // nothing was paid, nothing is owed
    expect((await listMatchEvents(db, ctx(guest), d.id)).map((e) => e.code)).toEqual([
      'match_deposit_expired',
    ])
  })

  test('a result auto-confirms 48 h after the match ends, then the refund falls due and goes overdue', async () => {
    const id = await confirmed()
    const ended = at(KICKOFF + 1.5)
    await reportMatchResult(
      db,
      ctx(host),
      id,
      { outcome: 'played', hostScore: 1, guestScore: 4 },
      at(KICKOFF + 2),
    )
    // The window runs from the later of the end and the report.
    const confirmAt = at(KICKOFF + 2 + MATCH_RULES.resultConfirmHours)
    expect(ended.getTime()).toBeLessThan(at(KICKOFF + 2).getTime())
    expect(
      (await tick(new Date(confirmAt.getTime() - MS))).outcomes.map((o) => o.item.id),
    ).not.toContain(id)
    const due = await tick(confirmAt)
    expect(due.outcomes.find((o) => o.item.id === id)).toMatchObject({
      item: { kind: 'auto_confirm_result' },
      event: 'match_result_auto_confirmed',
    })
    const played = await getClubMatch(db, ctx(guest), id, confirmAt)
    expect(played.status).toBe('played')
    expect(played.result).toMatchObject({ confirmedBy: 'auto' })
    // The host lost 1-4 and still owes only the plain refund: the score never moves money.
    const [o] = played.obligations
    expect(o).toMatchObject({
      kind: 'refund',
      reason: 'match_played',
      amount: 300_000,
      debtorClubId: host.id,
      creditorClubId: guest.id,
      viewerRole: 'creditor',
      status: 'pending',
      pastDue: false,
    })
    const dueAt = new Date(confirmAt.getTime() + MATCH_RULES.obligationDueHours * H)
    expect(new Date(o!.dueAt).getTime()).toBe(dueAt.getTime())

    // Overdue: not a millisecond early, exactly at the due time, once.
    expect(
      (await tick(new Date(dueAt.getTime() - MS))).outcomes.map((x) => x.item.id),
    ).not.toContain(o!.id)
    const overdue = await tick(dueAt)
    expect(overdue.outcomes.find((x) => x.item.id === o!.id)).toMatchObject({
      item: { kind: 'mark_obligation_overdue', clubId: host.id },
      event: 'settlement_obligation_overdue',
    })
    expect((await tick(dueAt)).outcomes.map((x) => x.item.id)).not.toContain(o!.id)
    const flagged = await getTeamReputation(
      db,
      { userId: guest.admin },
      host.id,
      new Date(dueAt.getTime() + 3 * 24 * H + 1),
    )
    expect(flagged.settlement).toMatchObject({
      overdue: 1,
      flagged: true,
      unpaidObligationsCount: 1,
      oldestOverdueAt: dueAt,
      oldestOverdueDays: 3,
    })

    // The host pays late; the guest confirms: the flag clears, the record stays.
    await markObligationPaid(db, ctx(host), o!.id, { bankReference: 'FT2709' }, at(KICKOFF + 200))
    expect((await getTeamReputation(db, { userId: guest.admin }, host.id)).settlement.flagged).toBe(
      false,
    )
    const paid = await confirmObligationReceipt(db, ctx(guest), o!.id, at(KICKOFF + 201))
    expect(paid).toMatchObject({ status: 'paid_confirmed', settledLate: true })
    const rep = await getTeamReputation(db, { userId: guest.admin }, host.id)
    expect(rep.settlement).toEqual({
      overdue: 0,
      flagged: false,
      settled: 1,
      settledLate: 1,
      unpaidObligationsCount: 0,
      oldestOverdueAt: null,
      oldestOverdueDays: null,
    })

    const codes = (await listMatchEvents(db, ctx(host), id)).map((e) => e.code)
    expect(codes).toEqual([
      'match_result_auto_confirmed',
      'settlement_obligation_created',
      'settlement_obligation_overdue',
      'settlement_obligation_marked_paid',
      'settlement_receipt_confirmed',
    ])
  })

  test('a disputed result never auto-confirms', async () => {
    const id = await confirmed()
    await reportMatchResult(db, ctx(host), id, { outcome: 'no_show_guest' }, at(KICKOFF + 2))
    await reportMatchResult(
      db,
      ctx(guest),
      id,
      { outcome: 'played', hostScore: 0, guestScore: 0 },
      at(KICKOFF + 3),
    )
    const later = await tick(at(KICKOFF + 500))
    expect(later.outcomes.map((o) => o.item.id)).not.toContain(id)
    expect((await getClubMatch(db, ctx(host), id, at(KICKOFF + 500))).status).toBe('confirmed')
  })

  test('a host late cancel: double refund, overdue is recorded, a dispute freezes the flag', async () => {
    const id = await confirmed()
    const view = await cancelMatch(db, ctx(host), id, at(KICKOFF - 1))
    const [o] = view.obligations
    expect(o).toMatchObject({ kind: 'double_refund', amount: 600_000, reason: 'host_late_cancel' })
    const before = (await getTeamReputation(db, { userId: guest.admin }, host.id)).settlement
    const dueAt = new Date(o!.dueAt)
    await tick(dueAt)
    const flagged = (await getTeamReputation(db, { userId: guest.admin }, host.id)).settlement
    expect(flagged.overdue).toBe(before.overdue + 1)
    // The host contests the amount: frozen while disputed, back once it concedes.
    await openObligationDispute(db, ctx(host), o!.id, { reason: 'amount_incorrect' }, dueAt)
    expect((await getTeamReputation(db, { userId: guest.admin }, host.id)).settlement.overdue).toBe(
      before.overdue,
    )
    await resolveObligationDispute(db, ctx(host), o!.id, { outcome: 'unpaid' }, dueAt)
    expect((await getTeamReputation(db, { userId: guest.admin }, host.id)).settlement.overdue).toBe(
      before.overdue + 1,
    )
  })

  test('two workers handling the same item at once produce one effect', async () => {
    const d = await openPost(0)
    const acceptBy = at(KICKOFF - MATCH_RULES.acceptCutoffBeforeStartHours)
    clock = acceptBy
    const item: SweepItem = { kind: 'close_acceptance', id: d.id, clubId: host.id }
    const results = await Promise.all([sweeper().handle(item), sweeper().handle(item)])
    expect(results.filter((r) => r.event !== null)).toHaveLength(1)
    expect((await listMatchEvents(db, ctx(host), d.id)).map((e) => e.code)).toEqual([
      'match_acceptance_closed',
    ])
  })

  test('a job naming the wrong club or an unknown id changes nothing; bad payloads are refused', async () => {
    const d = await openPost()
    clock = at(KICKOFF)
    await expect(
      sweeper().handle({ kind: 'close_acceptance', id: d.id, clubId: guest.id }),
    ).resolves.toMatchObject({ event: null })
    await expect(
      sweeper().handle({
        kind: 'mark_obligation_overdue',
        id: '00000000-0000-7000-8000-000000000000',
        clubId: host.id,
      }),
    ).resolves.toMatchObject({ event: null })
    await expect(sweeper().handle({ kind: 'nope', id: d.id, clubId: host.id })).rejects.toThrow()
    expect(sweepKey({ kind: 'close_acceptance', id: d.id, clubId: host.id })).toBe(
      `close_acceptance:${d.id}`,
    )
  })
})

describe('deadline sweeper on pg-boss', () => {
  test('the scheduled scan enqueues item jobs and the workers apply them', async () => {
    const d = await openPost()
    const acceptBy = at(KICKOFF - MATCH_RULES.acceptCutoffBeforeStartHours + 1000)
    const boss = new PgBoss({ db: fromPglite(client), backend: 'pglite' })
    await boss.start()
    try {
      await createMatchQueues(boss)
      await createMatchQueues(boss) // idempotent on restart
      const s = createMatchSweeper({
        db,
        now: () => acceptBy,
        enqueue: async (queue, data, key) =>
          (await boss.send(queue, data, { singletonKey: key })) !== null,
      })
      await registerMatchSweeper(boss, s, { pollingIntervalSeconds: 0.5 })
      // The scan is the scheduler's match_sweep job, on the queue it always had.
      const scheduler = createScheduler({
        db,
        boss,
        jobs: effectiveJobs({ scheduler: true, disabled: [], crons: {} }),
        handlers: { match_sweep: () => s.scan() },
        now: () => acceptBy,
      })
      await scheduler.start({ schedule: true, pollingIntervalSeconds: 0.5 })
      expect(JOB_QUEUES.match_sweep).toBe(MATCH_QUEUES.scan)
      const schedules = await boss.getSchedules()
      expect(schedules.filter((x) => x.name === MATCH_QUEUES.scan)).toMatchObject([
        { key: 'match_sweep', cron: '* * * * *', timezone: 'Asia/Ho_Chi_Minh' },
      ])
      await boss.send(MATCH_QUEUES.scan, null)

      const deadline = Date.now() + 30_000
      let events: string[] = []
      while (Date.now() < deadline) {
        events = (await listMatchEvents(db, ctx(host), d.id)).map((e) => e.code)
        if (events.length > 0) break
        await new Promise((r) => setTimeout(r, 200))
      }
      expect(events).toEqual(['match_acceptance_closed'])
    } finally {
      await boss.stop({ graceful: true, timeout: 5_000 })
    }
  })
})
