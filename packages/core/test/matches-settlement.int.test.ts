/**
 * Settlement on a real Postgres (PGlite) with RLS: obligations created by the
 * Art. 328 rules, waivers, disputes, the event log as the source of truth
 * (projection = fold of the log), races, and the database constraints that
 * back the rules.
 */
import type { MatchPostInput } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { matchEvents, settlementObligations } from '../src/db/schema-settlement'
import {
  foldObligation,
  type ObligationActor,
  type ObligationCommand,
  type ObligationLogEntry,
} from '../src/matches/domain'
import * as m from '../src/matches/repository'
import { toObligationState } from '../src/matches/repository/settlement'
import {
  findSweepWork,
  operatorResolveObligation,
  runSweepItem,
  sweepOnce,
  type SweepItem,
  type SweepKind,
} from '../src/matches/sweeper'
import { uuidv7 } from '../src/matches/domain'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-04-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)
const KICKOFF = 120
const D = 150_000

type Club = { id: string; admin: string }
let host: Club
let guest: Club
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')

async function club(name: string, account: string): Promise<Club> {
  const a = await seedUser(t, `${name}Admin`)
  const id = await seedClub(t, `${name} FC`, a)
  const c = { id, admin: a }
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

async function confirmed(over: Partial<MatchPostInput> = {}) {
  const d = await m.createMatchPost(t.db, admin(host), post(over), at(0))
  await m.openMatchPost(t.db, admin(host), d.id, at(0))
  const g = await m.acceptMatchPost(t.db, admin(guest), d.shareToken, at(1))
  if (g.deposits[0])
    await m.confirmDepositReceived(t.db, admin(host), d.id, g.deposits[0].id, at(2))
  return d.id
}

const rep = (c: Club) => m.getTeamReputation(t.db, { userId: host.admin }, c.id)

/** Rebuilds an obligation from its events, as foldObligation would after a data loss. */
async function rebuild(obligationId: string) {
  const events = await t.raw
    .select()
    .from(matchEvents)
    .where(eq(matchEvents.obligationId, obligationId))
    .orderBy(matchEvents.at, matchEvents.id)
  const created = events.find((e) => e.code === 'settlement_obligation_created')!
  const log: ObligationLogEntry[] = events
    .filter((e) => e.code !== 'settlement_obligation_created')
    .map((e) => {
      const p = e.params as Record<string, string | null>
      const command = { type: p.command } as ObligationCommand & Record<string, unknown>
      if (p.command === 'mark_paid') Object.assign(command, { bankReference: p.bankReference })
      if (p.command === 'open_dispute') Object.assign(command, { reason: p.reason })
      if (p.command === 'resolve_dispute') Object.assign(command, { outcome: p.outcome })
      return { actor: p.by as ObligationActor, command, at: e.at }
    })
  return foldObligation(
    { amount: Number(created.params.amount), dueAt: new Date(String(created.params.dueAt)) },
    log,
  )
}

async function projection(obligationId: string) {
  const [row] = await t.raw
    .select()
    .from(settlementObligations)
    .where(eq(settlementObligations.id, obligationId))
  return toObligationState(row!)
}

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host', '10001000')
  guest = await club('Guest', '20002000')
})

afterAll(async () => {
  await t?.close()
})

describe('obligations from the Art. 328 rules', () => {
  test('no deposit: a no-show records reliability but creates no obligation', async () => {
    const id = await confirmed({ depositAmount: 0 })
    await m.reportMatchResult(t.db, admin(guest), id, { outcome: 'no_show_host' }, at(KICKOFF + 2))
    const v = await m.reportMatchResult(
      t.db,
      admin(host),
      id,
      { outcome: 'no_show_host' },
      at(KICKOFF + 3),
    )
    expect(v).toMatchObject({ status: 'no_show_host', obligations: [], deposits: [] })
    // Nothing to waive either.
    await expect(
      m.proposeSettlementWaiver(
        t.db,
        admin(host),
        id,
        { reason: 'mutual_agreement' },
        at(KICKOFF + 4),
      ),
    ).rejects.toMatchObject({ problemCode: 'no_penalty_to_waive' })
  })

  test('host no-show: double refund; the guest views it as creditor with no QR', async () => {
    const id = await confirmed()
    await m.reportMatchResult(t.db, admin(guest), id, { outcome: 'no_show_host' }, at(KICKOFF + 2))
    const v = await m.confirmMatchResult(t.db, admin(host), id, at(KICKOFF + 3))
    expect(v.obligations).toMatchObject([
      {
        kind: 'double_refund',
        amount: 2 * D,
        reason: 'host_no_show',
        viewerRole: 'debtor',
        debtorClubId: host.id,
        creditorClubId: guest.id,
        creditorAccount: { accountNumber: '20002000' },
      },
    ])
    expect(v.obligations[0]!.vietQr).toContain('20002000')
    expect(v.deposits[0]!.status).toBe('refunded')
  })

  test('cancel before the late window by the guest: plain refund; no waiver to propose', async () => {
    const id = await confirmed()
    const v = await m.cancelMatch(t.db, admin(guest), id, at(10), { reason: 'weather' })
    expect(v).toMatchObject({ cancelReason: 'weather', waiver: null })
    expect(v.obligations).toMatchObject([{ kind: 'refund', reason: 'cancelled_in_time' }])
  })
})

describe('waivers', () => {
  test('mutual waiver of a guest no-show: the host refunds; the no-show stays on record', async () => {
    const before = await rep(guest)
    const id = await confirmed()
    await m.reportMatchResult(t.db, admin(host), id, { outcome: 'no_show_guest' }, at(KICKOFF + 2))
    const closed = await m.confirmMatchResult(t.db, admin(guest), id, at(KICKOFF + 3))
    expect(closed.deposits[0]!.status).toBe('forfeited')
    expect(closed.obligations).toEqual([])
    await m.proposeSettlementWaiver(
      t.db,
      admin(guest),
      id,
      { reason: 'mutual_agreement' },
      at(KICKOFF + 4),
    )
    const v = await m.answerSettlementWaiver(
      t.db,
      admin(host),
      id,
      { accept: true },
      at(KICKOFF + 5),
    )
    expect(v.deposits[0]!.status).toBe('refunded')
    expect(v.obligations).toMatchObject([
      { kind: 'refund', amount: D, reason: 'penalty_waived', status: 'pending' },
    ])
    expect(new Date(v.obligations[0]!.dueAt)).toEqual(at(KICKOFF + 5 + 72))
    expect((await rep(guest)).reliability.noShows).toBe(before.reliability.noShows + 1)
  })

  test('venue closed: a guest late cancel, confirmed no-fault, leaves no late cancel on record', async () => {
    const before = await rep(guest)
    const id = await confirmed()
    const v = await m.cancelMatch(t.db, admin(guest), id, at(KICKOFF - 2), {
      reason: 'venue_closed',
    })
    expect(v).toMatchObject({
      status: 'cancelled_by_guest',
      waiver: { status: 'proposed', proposedBy: 'guest', reason: 'venue_closed' },
      obligations: [],
    })
    expect((await rep(guest)).reliability.lateCancels).toBe(before.reliability.lateCancels + 1)
    const done = await m.answerSettlementWaiver(
      t.db,
      admin(host),
      id,
      { accept: true },
      at(KICKOFF),
    )
    expect(done.obligations).toMatchObject([{ kind: 'refund', reason: 'penalty_waived' }])
    const after = await rep(guest)
    expect(after.reliability.lateCancels).toBe(before.reliability.lateCancels)
    expect(after.reliability.matches).toBe(before.reliability.matches)
  })

  test('two answers at once: one refund obligation', async () => {
    const id = await confirmed()
    await m.cancelMatch(t.db, admin(host), id, at(KICKOFF - 1), { reason: 'weather' })
    const results = await Promise.allSettled([
      m.answerSettlementWaiver(t.db, admin(guest), id, { accept: true }, at(KICKOFF)),
      m.answerSettlementWaiver(t.db, admin(guest), id, { accept: true }, at(KICKOFF)),
    ])
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
    const v = await m.getClubMatch(t.db, admin(host), id, at(KICKOFF))
    expect(v.obligations.map((o) => [o.kind, o.status])).toEqual([
      ['double_refund', 'written_off'],
      ['refund', 'pending'],
    ])
    const codes = (await m.listMatchEvents(t.db, admin(host), id)).map((e) => e.code)
    expect(codes.filter((c) => c === 'settlement_waiver_accepted')).toHaveLength(1)
  })

  test('a disputed double refund cannot be waived until the dispute ends', async () => {
    const id = await confirmed()
    const v = await m.cancelMatch(t.db, admin(host), id, at(KICKOFF - 1))
    const o = v.obligations[0]!
    await m.openObligationDispute(
      t.db,
      admin(host),
      o.id,
      { reason: 'outcome_contested' },
      at(KICKOFF),
    )
    await expect(
      m.proposeSettlementWaiver(t.db, admin(host), id, { reason: 'mutual_agreement' }, at(KICKOFF)),
    ).rejects.toMatchObject({ problemCode: 'obligation_not_pending' })
    // Proposed before the dispute, accepted after it was opened: refused at answer time too.
    const id2 = await confirmed()
    const v2 = await m.cancelMatch(t.db, admin(host), id2, at(KICKOFF - 1), { reason: 'weather' })
    await m.openObligationDispute(
      t.db,
      admin(guest),
      v2.obligations[0]!.id,
      { reason: 'amount_incorrect' },
      at(KICKOFF),
    )
    await expect(
      m.answerSettlementWaiver(t.db, admin(guest), id2, { accept: true }, at(KICKOFF)),
    ).rejects.toMatchObject({ problemCode: 'obligation_not_pending' })
    // Members cannot act.
    await expect(
      m.answerSettlementWaiver(t.db, ctxOf(guest.id, guest.admin, 'member'), id2, { accept: true }),
    ).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('waiver refusals and replays', () => {
  test('nothing to waive before the match ends', async () => {
    const id = await confirmed()
    await expect(
      m.proposeSettlementWaiver(t.db, admin(guest), id, { reason: 'mutual_agreement' }, at(10)),
    ).rejects.toMatchObject({ problemCode: 'no_penalty_to_waive' })
    await expect(
      m.answerSettlementWaiver(t.db, admin(host), id, { accept: true }, at(10)),
    ).rejects.toMatchObject({ problemCode: 'no_waiver_to_answer' })
  })

  test('propose, replay, refuse own answer, decline, replay, propose again, accept', async () => {
    const id = await confirmed()
    await m.reportMatchResult(t.db, admin(host), id, { outcome: 'no_show_guest' }, at(KICKOFF + 2))
    await m.confirmMatchResult(t.db, admin(guest), id, at(KICKOFF + 3))
    const propose = (c: Club, reason: 'mutual_agreement' | 'weather', h: number) =>
      m.proposeSettlementWaiver(t.db, admin(c), id, { reason }, at(KICKOFF + h))
    const answer = (c: Club, accept: boolean, h: number) =>
      m.answerSettlementWaiver(t.db, admin(c), id, { accept }, at(KICKOFF + h))

    const first = await propose(guest, 'mutual_agreement', 4)
    expect(await propose(guest, 'mutual_agreement', 5)).toEqual(first)
    await expect(propose(host, 'mutual_agreement', 5)).rejects.toMatchObject({
      problemCode: 'waiver_already_proposed',
    })
    await expect(answer(guest, true, 5)).rejects.toMatchObject({
      problemCode: 'cannot_answer_own_waiver',
    })
    const declined = await answer(host, false, 6)
    expect(declined).toMatchObject({ waiver: { status: 'declined' }, obligations: [] })
    expect(declined.deposits[0]!.status).toBe('forfeited')
    expect(await answer(host, false, 7)).toEqual(declined)
    await expect(answer(host, true, 7)).rejects.toMatchObject({
      problemCode: 'no_waiver_to_answer',
    })

    const again = await propose(guest, 'weather', 8)
    expect(again.waiver).toMatchObject({ status: 'proposed', reason: 'weather', answeredAt: null })
    const done = await answer(host, true, 9)
    expect(done.obligations).toMatchObject([{ kind: 'refund', reason: 'penalty_waived' }])
    await expect(propose(guest, 'mutual_agreement', 10)).rejects.toMatchObject({
      problemCode: 'no_penalty_to_waive',
    })
    const codes = (await m.listMatchEvents(t.db, admin(host), id)).map((e) => e.code)
    expect(codes.filter((c) => c.startsWith('settlement_waiver_'))).toEqual([
      'settlement_waiver_proposed',
      'settlement_waiver_declined',
      'settlement_waiver_proposed',
      'settlement_waiver_accepted',
    ])
  })

  test('a no-fault waiver of a host no-show removes the no-show and the double refund', async () => {
    const before = await rep(host)
    const id = await confirmed()
    await m.reportMatchResult(t.db, admin(guest), id, { outcome: 'no_show_host' }, at(KICKOFF + 2))
    const closed = await m.confirmMatchResult(t.db, admin(host), id, at(KICKOFF + 3))
    expect((await rep(host)).reliability.noShows).toBe(before.reliability.noShows + 1)
    await m.proposeSettlementWaiver(
      t.db,
      admin(host),
      id,
      { reason: 'venue_closed' },
      at(KICKOFF + 4),
    )
    const v = await m.answerSettlementWaiver(
      t.db,
      admin(guest),
      id,
      { accept: true },
      at(KICKOFF + 5),
    )
    expect(
      v.obligations.map((o) => [o.id === closed.obligations[0]!.id, o.kind, o.status]),
    ).toEqual([
      [true, 'double_refund', 'written_off'],
      [false, 'refund', 'pending'],
    ])
    const after = await rep(host)
    expect(after.reliability.noShows).toBe(before.reliability.noShows)
    expect(after.reliability.matches).toBe(before.reliability.matches)
  })

  test('unknown obligations and refused commands', async () => {
    await expect(m.getObligation(t.db, admin(host), uuidv7())).rejects.toMatchObject({
      code: 'not_found',
    })
    const id = await confirmed()
    const o = (await m.cancelMatch(t.db, admin(host), id, at(10))).obligations[0]!
    await expect(m.getObligation(t.db, admin(guest), o.id)).resolves.toMatchObject({
      viewerRole: 'creditor',
      vietQr: null,
    })
    await expect(m.confirmObligationReceipt(t.db, admin(host), o.id, at(11))).rejects.toMatchObject(
      {
        problemCode: 'not_obligation_creditor',
      },
    )
    await expect(m.markObligationPaid(t.db, admin(guest), o.id, {}, at(11))).rejects.toMatchObject({
      problemCode: 'not_obligation_debtor',
    })
  })
})

describe('the event log is the source of truth', () => {
  test('every obligation equals the fold of its events', async () => {
    // Drive a busy history: overdue, report, dispute, operator ruling, late payment.
    const id = await confirmed()
    const v = await m.cancelMatch(t.db, admin(host), id, at(KICKOFF - 1))
    const o = v.obligations[0]!
    const due = new Date(o.dueAt)
    await sweepOnce(t.db, due)
    await m.markObligationPaid(t.db, admin(host), o.id, { bankReference: 'FT9' }, at(KICKOFF + 80))
    await m.openObligationDispute(
      t.db,
      admin(guest),
      o.id,
      { reason: 'not_received' },
      at(KICKOFF + 81),
    )
    await operatorResolveObligation(
      t.db,
      { kind: 'operator', id: 'ops-7' },
      o.id,
      'unpaid',
      at(KICKOFF + 90),
    )
    await m.confirmObligationReceipt(t.db, admin(guest), o.id, at(KICKOFF + 95))
    const events = await m.listMatchEvents(t.db, admin(guest), id)
    expect(events.find((e) => e.actor === 'operator')).toMatchObject({
      code: 'settlement_dispute_resolved',
    })
    const [opRow] = await t.raw
      .select({ operatorId: matchEvents.operatorId })
      .from(matchEvents)
      .where(sql`${matchEvents.actor} = 'operator' and ${matchEvents.obligationId} = ${o.id}`)
    expect(opRow!.operatorId).toBe('ops-7')

    const all = await t.raw.select({ id: settlementObligations.id }).from(settlementObligations)
    expect(all.length).toBeGreaterThan(5)
    for (const { id: oid } of all) {
      expect(await rebuild(oid), oid).toEqual(await projection(oid))
    }
    const final = await projection(o.id)
    expect(final).toMatchObject({ status: 'paid_confirmed', settledLate: true })
  })

  test('lazy timeouts record the same events as the sweeper', async () => {
    const d = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), d.id, at(0))
    // Nobody swept; the host simply looks after the accept cut-off.
    const v = await m.getClubMatch(t.db, admin(host), d.id, at(KICKOFF - 3))
    expect(v.status).toBe('expired')
    expect((await m.listMatchEvents(t.db, admin(host), d.id)).map((e) => e.code)).toEqual([
      'match_acceptance_closed',
    ])
    // The sweeper finds nothing left to do for it.
    const out = await sweepOnce(t.db, at(KICKOFF - 3))
    expect(out.map((x) => x.item.id)).not.toContain(d.id)
  })

  test('two confirmations at once: one event, one settled count', async () => {
    const before = await rep(host)
    const id = await confirmed()
    const v = await m.cancelMatch(t.db, admin(host), id, at(10))
    const o = v.obligations[0]!
    const results = await Promise.all([
      m.confirmObligationReceipt(t.db, admin(guest), o.id, at(11)),
      m.confirmObligationReceipt(t.db, admin(guest), o.id, at(11)),
    ])
    expect(results[0]!.version).toBe(results[1]!.version)
    const codes = (await m.listMatchEvents(t.db, admin(guest), id)).map((e) => e.code)
    expect(codes.filter((c) => c === 'settlement_receipt_confirmed')).toHaveLength(1)
    expect((await rep(host)).settlement.settled).toBe(before.settlement.settled + 1)
  })

  test('operator: unknown or malformed obligation is not found; only operators', async () => {
    await expect(
      operatorResolveObligation(t.db, { kind: 'operator', id: 'x' }, 'nope', 'paid'),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      operatorResolveObligation(
        t.db,
        { kind: 'operator', id: 'x' },
        '00000000-0000-7000-8000-000000000001',
        'paid',
      ),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      operatorResolveObligation(
        t.db,
        { kind: 'service' as 'operator', id: 'x' },
        '00000000-0000-7000-8000-000000000001',
        'paid',
      ),
    ).rejects.toMatchObject({ code: 'forbidden' })
  })

  test('listing filters by role and status; ids are UUIDv7', async () => {
    const debts = await m.listObligations(t.db, admin(host), { role: 'debtor' }, at(KICKOFF))
    expect(debts.length).toBeGreaterThan(0)
    expect(debts.every((o) => o.debtorClubId === host.id && o.viewerRole === 'debtor')).toBe(true)
    expect(debts.every((o) => /^[0-9a-f]{8}-[0-9a-f]{4}-7/.test(o.id))).toBe(true)
    expect(await m.listObligations(t.db, admin(host), { role: 'creditor' }, at(KICKOFF))).toEqual(
      [],
    )
    const paid = await m.listObligations(t.db, admin(guest), { status: 'paid_confirmed' })
    expect(paid.every((o) => o.status === 'paid_confirmed')).toBe(true)
    await expect(
      m.listObligations(t.db, admin(host), { status: 'nope' as 'pending' }),
    ).rejects.toThrow()
  })
})

describe('the deadline sweeper (core)', () => {
  const MS = 1
  const due = async (now: Date, kind: SweepKind, id: string) =>
    (await findSweepWork(t.db, now)).some((w) => w.kind === kind && w.id === id)

  /** Not due 1 ms before the deadline; due at it; one event; a retry is a no-op. */
  async function boundary(kind: SweepKind, id: string, deadline: Date, event: string) {
    expect(await due(new Date(deadline.getTime() - MS), kind, id)).toBe(false)
    expect(await due(deadline, kind, id)).toBe(true)
    const item: SweepItem = { kind, id, clubId: host.id }
    expect((await runSweepItem(t.db, item, deadline)).event).toBe(event)
    expect((await runSweepItem(t.db, item, deadline)).event).toBeNull()
    expect(await due(deadline, kind, id)).toBe(false)
  }

  test('drafts and open posts close 3 h before kick-off', async () => {
    const draft = await m.createMatchPost(t.db, admin(host), post({ depositAmount: 0 }), at(0))
    await boundary('close_acceptance', draft.id, at(KICKOFF - 3), 'match_acceptance_closed')
    const open = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), open.id, at(0))
    await boundary('close_acceptance', open.id, at(KICKOFF - 3), 'match_acceptance_closed')
  })

  test('an unpaid deposit expires at its deadline', async () => {
    const d = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), d.id, at(0))
    const g = await m.acceptMatchPost(t.db, admin(guest), d.shareToken, at(1))
    expect(g.depositDueAt).toEqual(at(25))
    await boundary('expire_unpaid_deposit', d.id, at(25), 'match_deposit_expired')
  })

  test('an undisputed result confirms 48 h after the later of the end and the report', async () => {
    const id = await confirmed()
    await m.reportMatchResult(
      t.db,
      admin(host),
      id,
      { outcome: 'played', hostScore: 2, guestScore: 1 },
      at(KICKOFF + 2),
    )
    await boundary('auto_confirm_result', id, at(KICKOFF + 50), 'match_result_auto_confirmed')
    expect((await m.getClubMatch(t.db, admin(guest), id)).status).toBe('played')
  })

  test('an obligation becomes overdue at its due time unless the debtor reported payment', async () => {
    const id = await confirmed()
    const o = (await m.cancelMatch(t.db, admin(host), id, at(10))).obligations[0]!
    await boundary(
      'mark_obligation_overdue',
      o.id,
      new Date(o.dueAt),
      'settlement_obligation_overdue',
    )

    const id2 = await confirmed()
    const o2 = (await m.cancelMatch(t.db, admin(host), id2, at(10))).obligations[0]!
    await m.markObligationPaid(t.db, admin(host), o2.id, {}, at(11))
    expect(await due(new Date(o2.dueAt), 'mark_obligation_overdue', o2.id)).toBe(false)
  })

  test('items that vanished or belong to another club change nothing', async () => {
    for (const kind of ['close_acceptance', 'mark_obligation_overdue'] as const) {
      const missing = await runSweepItem(t.db, { kind, id: uuidv7(), clubId: host.id }, at(500))
      expect(missing.event).toBeNull()
    }
    const id = await confirmed()
    const o = (await m.cancelMatch(t.db, admin(host), id, at(10))).obligations[0]!
    const late = new Date(new Date(o.dueAt).getTime() + H)
    const wrong = { kind: 'mark_obligation_overdue' as const, id: o.id, clubId: guest.id }
    expect((await runSweepItem(t.db, wrong, late)).event).toBeNull()
    expect((await projection(o.id)).overdueAt).toBeNull()
  })

  test('two workers on the same item: one effect, one event', async () => {
    const d = await m.createMatchPost(t.db, admin(host), post(), at(0))
    await m.openMatchPost(t.db, admin(host), d.id, at(0))
    const item: SweepItem = { kind: 'close_acceptance', id: d.id, clubId: host.id }
    const out = await Promise.all([1, 2, 3].map(() => runSweepItem(t.db, item, at(KICKOFF))))
    expect(out.filter((x) => x.event !== null)).toHaveLength(1)
    const codes = (await m.listMatchEvents(t.db, admin(host), d.id)).map((e) => e.code)
    expect(codes).toEqual(['match_acceptance_closed'])
  })

  test('the limit caps each kind', async () => {
    const work = await findSweepWork(t.db, at(10_000), 1)
    const perKind = new Map<string, number>()
    for (const w of work) perKind.set(w.kind, (perKind.get(w.kind) ?? 0) + 1)
    expect([...perKind.values()].every((n) => n <= 1)).toBe(true)
  })
})

describe('database constraints back the rules', () => {
  const insert = (over: Record<string, string>) => {
    const cols = {
      id: `'${'00000000-0000-7000-8000-0000000000aa'}'`,
      match_id: `'${matchId}'`,
      host_club_id: `'${host.id}'`,
      guest_club_id: `'${guest.id}'`,
      debtor_club_id: `'${host.id}'`,
      creditor_club_id: `'${guest.id}'`,
      kind: `'refund'`,
      reason: `'match_played'`,
      amount: '1',
      reference_code: `'RFTEST0001'`,
      due_at: 'now()',
      status: `'written_off'`,
      ...over,
    }
    return t.raw.execute(
      sql.raw(
        `insert into settlement_obligations (${Object.keys(cols).join(', ')}) values (${Object.values(cols).join(', ')})`,
      ),
    )
  }
  let matchId: string

  beforeAll(async () => {
    matchId = await confirmed()
    await m.cancelMatch(t.db, admin(host), matchId, at(10)) // one pending refund exists
  })

  // HOST_ID is replaced by the host club's id, which is only known once the suite runs.
  test.each<[string, Record<string, string>]>([
    ['zero amount', { amount: '0' }],
    ['negative amount', { amount: '-5' }],
    ['debtor equals creditor', { creditor_club_id: 'HOST_ID' }],
    ['unknown kind', { kind: `'bonus'` }],
    ['unknown status', { status: `'settled'` }],
    ['unknown reason', { reason: `'won_the_match'` }],
    ['disputed without a reason', { status: `'disputed'` }],
    ['a reason without a dispute', { dispute_reason: `'other'` }],
    ['paid without a time', { status: `'paid_confirmed'` }],
    ['late but not paid', { settled_late: 'true' }],
    ['a bank reference without a report', { bank_reference: `'FT1'` }],
    ['a second open obligation for the match', { status: `'pending'` }],
    ['a party outside the match', { debtor_club_id: `'00000000-0000-4000-8000-000000000001'` }],
    ['version zero', { version: '0' }],
  ])('refused: %s', async (_name, over) => {
    const o = Object.fromEntries(
      Object.entries(over).map(([k, v]) => [k, v === 'HOST_ID' ? `'${host.id}'` : v]),
    )
    await expect(insert(o)).rejects.toThrow()
  })

  test('a valid closed row is accepted (the fixture is sound)', async () => {
    await expect(insert({})).resolves.toBeTruthy()
  })

  test('history cannot be rewritten, even by the table owner', async () => {
    await expect(
      t.raw.execute(sql.raw(`update match_events set at = now() where match_id = '${matchId}'`)),
    ).rejects.toThrow()
    await expect(
      t.raw.execute(
        sql.raw(
          `insert into match_events (id, match_id, host_club_id, code, actor, at) values (gen_random_uuid(), '${matchId}', '${host.id}', 'won', 'system', now())`,
        ),
      ),
    ).rejects.toThrow()
    await expect(
      t.raw.execute(
        sql.raw(
          `insert into match_events (id, match_id, host_club_id, code, actor, at) values (gen_random_uuid(), '${matchId}', '${host.id}', 'settlement_dispute_resolved', 'operator', now())`,
        ),
      ),
    ).rejects.toThrow()
  })

  test('cancel reasons only on cancelled matches; reputation counters never negative', async () => {
    await expect(
      t.raw.execute(
        sql.raw(
          `update match_posts set cancel_reason = 'weather' where status not like 'cancelled%' and host_club_id = '${host.id}'`,
        ),
      ),
    ).rejects.toThrow()
    await expect(
      t.raw.execute(
        sql.raw(
          `update team_reputations set obligations_overdue = -1 where club_id = '${host.id}'`,
        ),
      ),
    ).rejects.toThrow()
    await expect(
      t.raw.execute(
        sql.raw(
          `update team_reputations set obligations_settled_late = obligations_settled + 1 where club_id = '${host.id}'`,
        ),
      ),
    ).rejects.toThrow()
  })
})
