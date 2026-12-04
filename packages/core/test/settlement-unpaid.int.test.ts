/**
 * Unpaid obligations on a real Postgres (PGlite) with RLS (ADR 0031):
 * - the sweeper's overdue transition publishes `settlement.obligation_overdue` once, and
 *   the dispatcher tells both clubs' admins, each from its own side;
 * - the flagged-obligation projection and team_reputations (count, oldest overdue) follow
 *   every transition, across several matches of one debtor, and under concurrency;
 * - opponent suggestions lower the score and explain it with `unpaid_obligation`;
 * - the projection's RLS: public read, writes only by a party of the obligation.
 */
import { OpponentQuery, type MatchPostInput } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import { notifications } from '../src/db/schema'
import { teamReputations } from '../src/db/schema-matches'
import { teamUnpaidObligations } from '../src/db/schema-settlement'
import { domainEvents } from '../src/db/outbox-schema'
import { setDiscoveryProfile, suggestOpponents } from '../src/discovery/repository'
import * as m from '../src/matches/repository'
import { operatorResolveObligation, runSweepItem, sweepOnce } from '../src/matches/sweeper'
import { dispatchOutbox } from '../src/notifications'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const DAY = 24 * H
const T0 = new Date('2027-04-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)
const KICKOFF = 120
const D = 150_000

type Club = { id: string; admin: string; member: string }
let host: Club
let guest: Club
let third: Club
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')

async function club(name: string, account: string): Promise<Club> {
  const a = await seedUser(t, `${name}Admin`)
  const id = await seedClub(t, `${name} FC`, a)
  const member = await seedUser(t, `${name}Member`)
  await seedMember(t, id, member)
  const c = { id, admin: a, member }
  await m.setPaymentAccount(t.db, admin(c), {
    bankBin: '970436',
    accountNumber: account,
    accountName: `${name.toUpperCase()} ADMIN`,
  })
  return c
}

const post = (over: Partial<MatchPostInput> = {}): MatchPostInput => ({
  venueName: 'Pitch 1',
  startsAt: at(KICKOFF).toISOString(),
  endsAt: at(KICKOFF + 1.5).toISOString(),
  pitchType: 'five_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: D,
  ...over,
})

/** A confirmed match between `h` (host) and `g`, deposit paid. */
async function confirmed(h: Club, g: Club) {
  const d = await m.createMatchPost(t.db, admin(h), post(), at(0))
  await m.openMatchPost(t.db, admin(h), d.id, at(0))
  const v = await m.acceptMatchPost(t.db, admin(g), d.shareToken, at(1))
  await m.confirmDepositReceived(t.db, admin(h), d.id, v.deposits[0]!.id, at(2))
  return d.id
}

/** The host cancels: the host owes the guest the deposit back (a double refund when late). */
async function hostOwes(h: Club, g: Club, cancelAt = at(10)) {
  const id = await confirmed(h, g)
  const o = (await m.cancelMatch(t.db, admin(h), id, cancelAt)).obligations[0]!
  return { matchId: id, obligation: o, dueAt: new Date(o.dueAt) }
}

const rep = (c: Club, now: Date) => m.getTeamReputation(t.db, { userId: third.admin }, c.id, now)

async function stored(c: Club) {
  const [row] = await t.raw.select().from(teamReputations).where(eq(teamReputations.clubId, c.id))
  const rows = await t.raw
    .select()
    .from(teamUnpaidObligations)
    .where(eq(teamUnpaidObligations.clubId, c.id))
  return { row: row!, projection: rows }
}

async function overdueEvents(obligationId: string) {
  return t.raw
    .select()
    .from(domainEvents)
    .where(
      and(
        eq(domainEvents.code, 'settlement.obligation_overdue'),
        eq(domainEvents.subjectId, obligationId),
      ),
    )
}

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host', '10001000')
  guest = await club('Guest', '20002000')
  third = await club('Third', '30003000')
})

afterAll(async () => {
  await t?.close()
})

describe('settlement.obligation_overdue', () => {
  test('one event when the sweeper records the obligation overdue, none before, none again', async () => {
    const { matchId, obligation, dueAt } = await hostOwes(host, guest)
    const item = { kind: 'mark_obligation_overdue' as const, id: obligation.id, clubId: host.id }
    expect((await runSweepItem(t.db, item, new Date(dueAt.getTime() - 1))).event).toBeNull()
    expect(await overdueEvents(obligation.id)).toHaveLength(0)

    expect((await runSweepItem(t.db, item, dueAt)).event).toBe('settlement_obligation_overdue')
    expect((await runSweepItem(t.db, item, new Date(dueAt.getTime() + H))).event).toBeNull()
    const events = await overdueEvents(obligation.id)
    expect(events).toHaveLength(1)
    const e = events[0]!
    expect(e).toMatchObject({
      subjectType: 'obligation',
      dedupeKey: `settlement.obligation_overdue:${obligation.id}`,
      actorUserId: null,
    })
    expect([...e.audienceClubIds].sort()).toEqual([host.id, guest.id].sort())
    expect(e.occurredAt.toISOString()).toBe(dueAt.toISOString())
    expect(e.params).toEqual({
      obligationId: obligation.id,
      matchId,
      hostClubId: host.id,
      guestClubId: guest.id,
      debtorClubId: host.id,
      creditorClubId: guest.id,
      amount: obligation.amount,
      dueAt: dueAt.toISOString(),
      overdueAt: dueAt.toISOString(),
    })
  })

  test('the dispatcher tells both clubs’ admins (not members), each from its own side', async () => {
    const { obligation, dueAt } = await hostOwes(host, guest)
    await sweepOnce(t.db, dueAt)
    // Drain everything queued so far (earlier tests' events included).
    for (let i = 0; i < 20; i++) {
      const r = await dispatchOutbox(t.db, { now: dueAt, limit: 100 })
      if (r.events + r.failed === 0) break
    }
    const rows = await t.raw
      .select()
      .from(notifications)
      .where(sql`${notifications.params}->>'obligationId' = ${obligation.id}`)
    const byRecipient = new Map(rows.map((r) => [r.recipientId, r]))
    expect([...byRecipient.keys()].sort()).toEqual([host.admin, guest.admin].sort())
    expect(byRecipient.get(host.admin)).toMatchObject({
      clubId: host.id,
      messageKey: 'settlementOverdueDebtor',
      category: 'payments',
      params: { obligationId: obligation.id, club: 'Guest FC', amount: D },
    })
    expect(byRecipient.get(guest.admin)).toMatchObject({
      clubId: guest.id,
      messageKey: 'settlementOverdueCreditor',
      params: { club: 'Host FC', amount: D },
    })
    // A replayed dispatch adds nothing.
    await dispatchOutbox(t.db, { now: dueAt, limit: 100 })
    const again = await t.raw
      .select()
      .from(notifications)
      .where(sql`${notifications.params}->>'obligationId' = ${obligation.id}`)
    expect(again).toHaveLength(2)
  })

  test('paying before the due time: no event, nothing unpaid', async () => {
    const { obligation, dueAt } = await hostOwes(third, guest)
    await m.markObligationPaid(t.db, admin(third), obligation.id, {}, at(11))
    await sweepOnce(t.db, new Date(dueAt.getTime() + DAY))
    expect(await overdueEvents(obligation.id)).toHaveLength(0)
    expect((await rep(third, at(KICKOFF))).settlement.unpaidObligationsCount).toBe(0)
  })
})

describe('unpaid obligations on team reputation', () => {
  let debtor: Club
  let creditorA: Club
  let creditorB: Club

  beforeAll(async () => {
    debtor = await club('Debtor', '40004000')
    creditorA = await club('CredA', '50005000')
    creditorB = await club('CredB', '60006000')
  })

  test('count and oldest follow every transition, across matches with different clubs', async () => {
    const first = await hostOwes(debtor, creditorA, at(10))
    const second = await hostOwes(debtor, creditorB, at(20))
    expect((await rep(debtor, at(30))).settlement).toMatchObject({
      unpaidObligationsCount: 0,
      overdue: 0,
      flagged: false,
      oldestOverdueAt: null,
      oldestOverdueDays: null,
    })

    await sweepOnce(t.db, first.dueAt)
    let r = await rep(debtor, first.dueAt)
    expect(r.settlement).toMatchObject({
      unpaidObligationsCount: 1,
      overdue: 1,
      flagged: true,
      oldestOverdueDays: 0,
    })
    expect(r.settlement.oldestOverdueAt?.toISOString()).toBe(first.dueAt.toISOString())

    await sweepOnce(t.db, second.dueAt)
    // Whole days at the boundary: 2 days and 1 ms later is 2, 3 days less 1 ms is still 2.
    const twoDays = new Date(first.dueAt.getTime() + 2 * DAY)
    r = await rep(debtor, twoDays)
    expect(r.settlement.unpaidObligationsCount).toBe(2)
    expect(r.settlement.oldestOverdueAt?.toISOString()).toBe(first.dueAt.toISOString())
    expect(r.settlement.oldestOverdueDays).toBe(2)
    expect((await rep(debtor, new Date(twoDays.getTime() - 1))).settlement.oldestOverdueDays).toBe(
      1,
    )
    expect((await stored(debtor)).projection).toHaveLength(2)

    // The older one is reported paid: the oldest moves to the remaining one.
    await m.markObligationPaid(t.db, admin(debtor), first.obligation.id, {}, at(KICKOFF + 100))
    r = await rep(debtor, at(KICKOFF + 100))
    expect(r.settlement.unpaidObligationsCount).toBe(1)
    expect(r.settlement.oldestOverdueAt?.toISOString()).toBe(second.dueAt.toISOString())

    // The creditor disputes the report: pending again, flagged again, oldest back.
    await m.openObligationDispute(
      t.db,
      admin(creditorA),
      first.obligation.id,
      { reason: 'not_received' },
      at(KICKOFF + 101),
    )
    // A dispute freezes it: disputed obligations do not count.
    expect((await rep(debtor, at(KICKOFF + 101))).settlement.unpaidObligationsCount).toBe(1)
    await operatorResolveObligation(
      t.db,
      { kind: 'operator', id: 'ops-1' },
      first.obligation.id,
      'unpaid',
      at(KICKOFF + 102),
    )
    r = await rep(debtor, at(KICKOFF + 102))
    expect(r.settlement.unpaidObligationsCount).toBe(2)
    expect(r.settlement.oldestOverdueAt?.toISOString()).toBe(first.dueAt.toISOString())
    // Still only one overdue event per obligation: overdue_at is history, never re-recorded.
    expect(await overdueEvents(first.obligation.id)).toHaveLength(1)

    // Both settle: nothing unpaid, settled late twice.
    for (const [o, cred] of [
      [first.obligation, creditorA],
      [second.obligation, creditorB],
    ] as const) {
      await m.markObligationPaid(t.db, admin(debtor), o.id, {}, at(KICKOFF + 110))
      await m.confirmObligationReceipt(t.db, admin(cred), o.id, at(KICKOFF + 111))
    }
    r = await rep(debtor, at(KICKOFF + 112))
    expect(r.settlement).toMatchObject({
      unpaidObligationsCount: 0,
      overdue: 0,
      flagged: false,
      oldestOverdueAt: null,
      oldestOverdueDays: null,
      settled: 2,
      settledLate: 2,
    })
    expect((await stored(debtor)).projection).toEqual([])
  })

  test('two obligations of one debtor go overdue at once: both counted, oldest is the min', async () => {
    const d2 = await club('Debtor2', '70007000')
    const a = await hostOwes(d2, creditorA, at(10))
    const b = await hostOwes(d2, creditorB, at(10.5))
    const late = new Date(Math.max(a.dueAt.getTime(), b.dueAt.getTime()) + H)
    await Promise.all(
      [a, b].map((x) =>
        runSweepItem(
          t.db,
          { kind: 'mark_obligation_overdue', id: x.obligation.id, clubId: d2.id },
          late,
        ),
      ),
    )
    const { row, projection } = await stored(d2)
    expect(row.obligationsOverdue).toBe(2)
    expect(projection).toHaveLength(2)
    expect(row.oldestOverdueAt?.toISOString()).toBe(late.toISOString())
  })

  test('the database keeps count and oldest consistent', async () => {
    await expect(
      t.raw.execute(
        sql`update team_reputations set obligations_overdue = 1, oldest_overdue_at = null where club_id = ${host.id}`,
      ),
    ).rejects.toThrow()
    await expect(
      t.raw.execute(
        sql`update team_reputations set obligations_overdue = 0, oldest_overdue_at = now() where club_id = ${host.id}`,
      ),
    ).rejects.toThrow()
  })
})

describe('the projection’s access rules', () => {
  test('public read; a club that is not a party cannot add or remove rows', async () => {
    const { obligation, dueAt } = await hostOwes(host, guest, at(30))
    await sweepOnce(t.db, dueAt)
    // Any club may read it (it is reputation).
    const seen = await withClub(t.db, admin(third), (tx) =>
      tx
        .select()
        .from(teamUnpaidObligations)
        .where(eq(teamUnpaidObligations.obligationId, obligation.id)),
    )
    expect(seen).toHaveLength(1)
    // An outsider cannot delete it: the policy does not see the obligation.
    await withClub(t.db, admin(third), (tx) =>
      tx.delete(teamUnpaidObligations).where(eq(teamUnpaidObligations.obligationId, obligation.id)),
    )
    expect((await stored(host)).projection.map((p) => p.obligationId)).toContain(obligation.id)
    // Nor insert a fake one for another club's obligation.
    const other = await hostOwes(guest, host, at(31))
    await expect(
      withClub(t.db, admin(third), (tx) =>
        tx
          .insert(teamUnpaidObligations)
          .values({ obligationId: other.obligation.id, clubId: guest.id, overdueAt: at(40) }),
      ),
    ).rejects.toThrow()
    // A party cannot file it under the wrong debtor either.
    await expect(
      withClub(t.db, admin(guest), (tx) =>
        tx
          .insert(teamUnpaidObligations)
          .values({ obligationId: other.obligation.id, clubId: host.id, overdueAt: at(40) }),
      ),
    ).rejects.toThrow()
  })
})

describe('opponent suggestions', () => {
  test('an unpaid obligation lowers the score and is explained; paying restores it', async () => {
    const viewer = await club('Viewer', '80008000')
    const clean = await club('Clean', '90009000')
    const owing = await club('Owing', '91009100')
    const home = { lat: 10.73, lng: 106.72 }
    for (const c of [viewer, clean, owing]) {
      await setDiscoveryProfile(t.db, admin(c), {
        discoverable: true,
        home,
        areaLabel: 'District 7',
        pitchTypes: [],
      })
    }
    const { obligation, dueAt } = await hostOwes(owing, third, at(10))
    await sweepOnce(t.db, dueAt)
    const now = new Date(dueAt.getTime() + 14 * DAY)
    const list = await suggestOpponents(t.db, admin(viewer), OpponentQuery.parse({}), { now })
    const byId = new Map(list.items.map((s) => [s.club.id, s]))
    const a = byId.get(clean.id)!
    const b = byId.get(owing.id)!
    expect(b.reasons).toContain('unpaid_obligation')
    expect(a.reasons).not.toContain('unpaid_obligation')
    expect(b.settlement).toEqual({ unpaidObligationsCount: 1, oldestOverdueDays: 14 })
    expect(a.settlement).toEqual({ unpaidObligationsCount: 0, oldestOverdueDays: null })
    // Same distance, level and activity: only the penalty differs (0.2 + 2 weeks x 0.05).
    expect(b.score).toBeCloseTo(a.score * 0.7, 3)
    expect(list.items.findIndex((s) => s.club.id === owing.id)).toBeGreaterThan(
      list.items.findIndex((s) => s.club.id === clean.id),
    )

    await m.markObligationPaid(t.db, admin(owing), obligation.id, {}, now)
    const after = await suggestOpponents(t.db, admin(viewer), OpponentQuery.parse({}), { now })
    const b2 = after.items.find((s) => s.club.id === owing.id)!
    expect(b2.reasons).not.toContain('unpaid_obligation')
    expect(b2.score).toBeCloseTo(a.score, 4)
  })
})
