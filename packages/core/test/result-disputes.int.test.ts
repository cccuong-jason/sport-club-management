/**
 * Disputed match results (ADR 0041) against a real database: a counter-report opens a
 * dispute; the clubs may still agree; an operator decides with a reason code; one appeal;
 * finalization (lazily, by the sweeper, or at once after an appeal) closes the match with
 * the decision's effects on reputation and the deposit; everything is idempotent and
 * serializes with late confirmations.
 */
import type { MatchPostInput } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import { domainEvents } from '../src/db/outbox-schema'
import { resultDisputeDecisions, resultDisputes } from '../src/db/result-dispute-schema'
import { matchResults, teamReputations } from '../src/db/schema-matches'
import { matchEvents, settlementObligations } from '../src/db/schema-settlement'
import { foldResultDispute } from '../src/matches/domain/result-dispute'
import * as m from '../src/matches/repository'
import {
  decideResultDispute,
  findDueDisputeFinalizations,
  getResultDisputeForOperator,
  listResultDisputes,
  summarizeCheckins,
} from '../src/matches/repository/result-disputes'
import { withMatchSystem } from '../src/matches/repository/tx'
import { findSweepWork, runSweepItem } from '../src/matches/sweeper'
import {
  createTestDb,
  ctxOf,
  firstRow,
  seedClub,
  seedMember,
  seedUser,
  type TestDb,
} from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-05-01T00:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const KICKOFF = 120
const AFTER = KICKOFF + 2
type Club = { id: string; admin: string; member: string }
let host: Club
let guest: Club
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const member = (c: Club) => ctxOf(c.id, c.member, 'member')
const OP = { kind: 'operator' as const, id: 'op-anna' }
const pitch = { lat: 10.78, lng: 106.7 }

const post: MatchPostInput = {
  venueName: 'Pitch 9',
  venueLocation: pitch,
  startsAt: at(KICKOFF).toISOString(),
  endsAt: at(KICKOFF + 1.5).toISOString(),
  pitchType: 'five_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 100_000,
}

async function club(name: string, account: string): Promise<Club> {
  const a = await seedUser(t, `${name}Admin`)
  const p = await seedUser(t, `${name}Player`)
  const id = await seedClub(t, `${name} FC`, a)
  await seedMember(t, id, p)
  const c = { id, admin: a, member: p }
  await m.setPaymentAccount(t.db, admin(c), {
    bankBin: '970436',
    accountNumber: account,
    accountName: `${name.toUpperCase()} ADMIN`,
  })
  return c
}

/** A confirmed match (deposit paid) that the clubs report differently: an open dispute. */
async function disputed(opts: { checkins?: boolean } = {}) {
  const d = await m.createMatchPost(t.db, admin(host), post, at(0))
  await m.openMatchPost(t.db, admin(host), d.id, at(0))
  const g = await m.acceptMatchPost(t.db, admin(guest), d.shareToken, at(1))
  await m.confirmDepositReceived(t.db, admin(host), d.id, g.deposits[0]!.id, at(2))
  if (opts.checkins !== false) {
    await m.checkInToMatch(
      t.db,
      admin(host),
      d.id,
      { ...pitch, accuracyM: 5 },
      undefined,
      at(KICKOFF),
    )
    await m.checkInToMatch(
      t.db,
      member(host),
      d.id,
      { ...pitch, accuracyM: 5 },
      undefined,
      at(KICKOFF + 0.1),
    )
  }
  await m.reportMatchResult(
    t.db,
    admin(host),
    d.id,
    { outcome: 'played', hostScore: 3, guestScore: 1 },
    at(AFTER),
  )
  await m.reportMatchResult(t.db, admin(guest), d.id, { outcome: 'no_show_host' }, at(AFTER + 1))
  const [row] = await t.raw.select().from(resultDisputes).where(eq(resultDisputes.matchId, d.id))
  return { matchId: d.id, disputeId: row!.id }
}

const reputation = async (clubId: string) =>
  (await t.raw.select().from(teamReputations).where(eq(teamReputations.clubId, clubId)))[0]

const eventsOf = async (matchId: string) =>
  t.raw
    .select()
    .from(matchEvents)
    .where(eq(matchEvents.matchId, matchId))
    .orderBy(matchEvents.at, matchEvents.id)

const outbox = async (code: string, disputeId: string) =>
  (await t.raw.select().from(domainEvents).where(eq(domainEvents.code, code))).filter(
    (e) => (e.params as { disputeId?: string }).disputeId === disputeId,
  )

const playedResult = {
  verdict: 'result' as const,
  outcome: 'played' as const,
  hostScore: 3,
  guestScore: 1,
  reason: 'checkin_evidence' as const,
}

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host', '1111111')
  guest = await club('Guest', '2222222')
})

afterAll(async () => {
  await t?.close()
})

describe('opening and settling', () => {
  test('a counter-report opens a dispute with both claims; the log rebuilds it', async () => {
    const { matchId, disputeId } = await disputed()
    const view = await m.getResultDispute(t.db, admin(guest), matchId, at(AFTER + 2))
    expect(view).toMatchObject({
      id: disputeId,
      status: 'open',
      viewerSide: 'guest',
      canAppeal: false,
      claims: {
        host: { outcome: 'played', hostScore: 3, guestScore: 1 },
        guest: { outcome: 'no_show_host', hostScore: null, guestScore: null },
      },
      decision: null,
      version: 1,
    })
    // Members read it too (the result concerns everyone); only admins act.
    expect((await m.getResultDispute(t.db, member(host), matchId, at(AFTER + 2))).viewerSide).toBe(
      'host',
    )
    const log = await eventsOf(matchId)
    expect(log.map((e) => e.code)).toContain('result_dispute_opened')
    const [row] = await t.raw.select().from(resultDisputes).where(eq(resultDisputes.id, disputeId))
    expect(foldResultDispute(log)?.claims).toEqual({
      host: { outcome: row!.hostClaimOutcome, hostScore: 3, guestScore: 1, at: row!.hostClaimedAt },
      guest: {
        outcome: 'no_show_host',
        hostScore: null,
        guestScore: null,
        at: row!.guestClaimedAt,
      },
    })
  })

  test('a further counter updates that side’s claim; the clubs agreeing settles it', async () => {
    const { matchId, disputeId } = await disputed()
    await m.reportMatchResult(
      t.db,
      admin(host),
      matchId,
      { outcome: 'played', hostScore: 2, guestScore: 1 },
      at(AFTER + 2),
    )
    let [row] = await t.raw.select().from(resultDisputes).where(eq(resultDisputes.id, disputeId))
    expect(row).toMatchObject({ status: 'open', hostClaimHostScore: 2, version: 2 })
    const closed = await m.confirmMatchResult(t.db, admin(guest), matchId, at(AFTER + 3))
    expect(closed.status).toBe('played')
    ;[row] = await t.raw.select().from(resultDisputes).where(eq(resultDisputes.id, disputeId))
    expect(row).toMatchObject({ status: 'settled', settledAt: at(AFTER + 3), version: 3 })
    expect((await eventsOf(matchId)).map((e) => e.code)).toEqual(
      expect.arrayContaining(['result_dispute_claim_updated', 'result_dispute_settled']),
    )
    // Nothing left to decide.
    await expect(
      decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 4)),
    ).rejects.toMatchObject({
      problemCode: 'dispute_not_open',
    })
  })

  test('only a party sees a dispute; a match without one is not found', async () => {
    const outsiderAdmin = await seedUser(t, 'OutsiderAdmin')
    const outsider = await seedClub(t, 'Outsider FC', outsiderAdmin)
    const { matchId } = await disputed()
    await expect(
      m.getResultDispute(t.db, ctxOf(outsider, outsiderAdmin, 'admin'), matchId, at(AFTER + 2)),
    ).rejects.toMatchObject({ code: 'not_found' })
    const plain = await m.createMatchPost(t.db, admin(host), post, at(0))
    await expect(m.getResultDispute(t.db, admin(host), plain.id, at(1))).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(m.getResultDispute(t.db, admin(host), 'nope', at(1))).rejects.toMatchObject({
      code: 'not_found',
    })
  })
})

describe('operators', () => {
  test('the queue, oldest first, and one status on request', async () => {
    const { disputeId } = await disputed()
    const queue = await listResultDisputes(t.db, OP)
    expect(queue.map((q) => q.id)).toContain(disputeId)
    expect(queue.every((q) => q.status === 'open' || q.status === 'appealed')).toBe(true)
    const times = queue.map((q) => q.openedAt.getTime())
    expect([...times].sort((a, b) => a - b)).toEqual(times)
    expect(
      (await listResultDisputes(t.db, OP, { status: 'settled' })).every(
        (q) => q.status === 'settled',
      ),
    ).toBe(true)
    await expect(listResultDisputes(t.db, { kind: 'operator', id: '' })).rejects.toMatchObject({
      code: 'forbidden',
    })
  })

  test('the detail: both claims, check-in evidence per side (no identities), the log', async () => {
    const { matchId, disputeId } = await disputed()
    const v = await getResultDisputeForOperator(t.db, OP, disputeId, at(AFTER + 2))
    expect(v.match).toMatchObject({
      status: 'confirmed',
      venueName: 'Pitch 9',
      depositAmount: 100_000,
      hostClubId: host.id,
      hostClubName: 'Host FC',
      guestClubId: guest.id,
      guestClubName: 'Guest FC',
    })
    expect(v.evidence.host).toMatchObject({
      players: 2,
      firstAt: at(KICKOFF),
      lastAt: at(KICKOFF + 0.1),
    })
    expect(v.evidence.guest).toEqual({
      players: 0,
      firstAt: null,
      lastAt: null,
      medianDistanceM: null,
    })
    expect(v.events.map((e) => e.code)).toContain('result_dispute_opened')
    expect(v.decisions).toEqual([])
    expect(JSON.stringify(v)).not.toContain(host.member)
    expect(v.matchId).toBe(matchId)
    await expect(
      getResultDisputeForOperator(t.db, OP, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', at(1)),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('summarizeCheckins: distinct players, first and last, median distance', () => {
    const u = (n: number) => `u${n}`
    expect(
      summarizeCheckins([
        { userId: u(1), checkedInAt: at(1), distanceM: 30 },
        { userId: u(2), checkedInAt: at(0), distanceM: 10 },
        { userId: u(2), checkedInAt: at(2), distanceM: null },
        { userId: u(3), checkedInAt: at(1.5), distanceM: 20 },
        { userId: u(4), checkedInAt: at(1.6), distanceM: 41 },
      ]),
    ).toEqual({ players: 4, firstAt: at(0), lastAt: at(2), medianDistanceM: 25 })
    expect(
      summarizeCheckins([{ userId: u(1), checkedInAt: at(1), distanceM: 7 }]).medianDistanceM,
    ).toBe(7)
  })
})

describe('a result decision, unappealed', () => {
  test('provisional for the window, then final: confirmed as `operator`, reputations and deposit follow', async () => {
    const { matchId, disputeId } = await disputed()
    const repBefore = await reputation(guest.id)
    const v = await decideResultDispute(
      t.db,
      OP,
      disputeId,
      { ...playedResult, note: 'Two check-ins at the pitch' },
      at(AFTER + 2),
    )
    expect(v).toMatchObject({
      status: 'decided',
      appealClosesAt: at(AFTER + 2 + 72),
      decision: { round: 1, verdict: 'result', outcome: 'played', hostScore: 3, guestScore: 1 },
      decisions: [
        {
          round: 1,
          operatorId: 'op-anna',
          note: 'Two check-ins at the pitch',
          reason: 'checkin_evidence',
        },
      ],
    })
    // Both clubs' admins are told, with the appeal deadline.
    const [note] = await outbox('match.result_dispute_decided', disputeId)
    expect(note!.params).toMatchObject({
      round: 1,
      verdict: 'result',
      appealClosesAt: at(AFTER + 74).toISOString(),
    })
    // The match is untouched while the decision is provisional.
    expect((await m.getClubMatch(t.db, admin(host), matchId, at(AFTER + 3))).status).toBe(
      'confirmed',
    )
    // Under review: the clubs can no longer report or confirm.
    await expect(
      m.confirmMatchResult(t.db, admin(host), matchId, at(AFTER + 3)),
    ).rejects.toMatchObject({ problemCode: 'result_under_review' })
    await expect(
      m.reportMatchResult(
        t.db,
        admin(guest),
        matchId,
        { outcome: 'played', hostScore: 3, guestScore: 1 },
        at(AFTER + 3),
      ),
    ).rejects.toMatchObject({ problemCode: 'result_under_review' })
    const view = await m.getResultDispute(t.db, admin(guest), matchId, at(AFTER + 3))
    expect(view.canAppeal).toBe(true)

    // The window passes: the next read finalizes (lazily).
    const after = await m.getClubMatch(t.db, admin(guest), matchId, at(AFTER + 2 + 72))
    expect(after.status).toBe('played')
    const [res] = await t.raw.select().from(matchResults).where(eq(matchResults.matchId, matchId))
    expect(res).toMatchObject({
      confirmedBy: 'operator',
      outcome: 'played',
      hostScore: 3,
      guestScore: 1,
    })
    const [row] = await t.raw.select().from(resultDisputes).where(eq(resultDisputes.id, disputeId))
    expect(row).toMatchObject({ status: 'final', appealClosesAt: null })
    expect((await reputation(guest.id))!.matches).toBe((repBefore?.matches ?? 0) + 1)
    // Played: the host refunds the guest's deposit (Art. 328, ADR 0026).
    const obligations = await t.raw
      .select()
      .from(settlementObligations)
      .where(eq(settlementObligations.matchId, matchId))
    expect(obligations.map((o) => o.reason)).toEqual(['match_played'])
    // Too late to appeal now.
    await expect(
      m.appealResultDispute(
        t.db,
        admin(guest),
        matchId,
        { reason: 'new_evidence' },
        at(AFTER + 80),
      ),
    ).rejects.toMatchObject({ problemCode: 'appeal_window_closed' })
    // The projection still equals the fold of its log.
    const fold = foldResultDispute(await eventsOf(matchId))
    expect(fold).toMatchObject({ status: 'final', version: row!.version })
  })

  test('a replayed decision changes nothing; a different one is refused', async () => {
    const { matchId, disputeId } = await disputed()
    const first = await decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 2))
    const again = await decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 3))
    expect(again.version).toBe(first.version)
    expect(again.decisions).toHaveLength(1)
    expect(await outbox('match.result_dispute_decided', disputeId)).toHaveLength(1)
    await expect(
      decideResultDispute(
        t.db,
        OP,
        disputeId,
        { verdict: 'void', reason: 'conflicting_evidence' },
        at(AFTER + 3),
      ),
    ).rejects.toMatchObject({ problemCode: 'dispute_already_decided' })
    await expect(
      decideResultDispute(
        t.db,
        OP,
        disputeId,
        { ...playedResult, reason: 'misconduct' } as never,
        at(AFTER + 3),
      ),
    ).rejects.toMatchObject({ name: 'ZodError' })
    expect(
      (await eventsOf(matchId)).filter((e) => e.code === 'result_dispute_decided'),
    ).toHaveLength(1)
  })

  test('the sweeper finalizes a due decision once', async () => {
    const { matchId, disputeId } = await disputed()
    await decideResultDispute(
      t.db,
      OP,
      disputeId,
      { verdict: 'result', outcome: 'no_show_host', reason: 'party_admission' },
      at(AFTER + 2),
    )
    const due = at(AFTER + 2 + 72)
    expect((await findSweepWork(t.db, at(AFTER + 3))).some((w) => w.id === matchId)).toBe(false)
    const item = (await findSweepWork(t.db, due)).find(
      (w) => w.kind === 'finalize_result_dispute' && w.id === matchId,
    )
    expect(item).toEqual({ kind: 'finalize_result_dispute', id: matchId, clubId: host.id })
    expect((await runSweepItem(t.db, item!, due)).event).toBe('result_dispute_finalized')
    expect((await runSweepItem(t.db, item!, due)).event).toBeNull()
    expect((await m.getClubMatch(t.db, admin(host), matchId, due)).status).toBe('no_show_host')
    // A no-show by the host: the guest's deposit comes back doubled (ADR 0026).
    const reasons = (
      await t.raw
        .select()
        .from(settlementObligations)
        .where(eq(settlementObligations.matchId, matchId))
    ).map((o) => o.reason)
    expect(reasons.length).toBeGreaterThan(0)
    expect(
      await withMatchSystem(t.db, (tx) => findDueDisputeFinalizations(tx, due, 50)),
    ).not.toContainEqual(expect.objectContaining({ id: matchId }))
  })
})

describe('appeals', () => {
  test('one appeal; the round-2 decision is final at once', async () => {
    const { matchId, disputeId } = await disputed()
    await decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 2))
    // Members cannot appeal; admins of either side can, once.
    await expect(
      m.appealResultDispute(
        t.db,
        member(guest),
        matchId,
        { reason: 'new_evidence' },
        at(AFTER + 3),
      ),
    ).rejects.toMatchObject({ code: 'forbidden' })
    const a = await m.appealResultDispute(
      t.db,
      admin(guest),
      matchId,
      { reason: 'new_evidence' },
      at(AFTER + 3),
    )
    expect(a).toMatchObject({
      status: 'appealed',
      appeal: { side: 'guest', reason: 'new_evidence' },
      canAppeal: false,
    })
    const replay = await m.appealResultDispute(
      t.db,
      admin(guest),
      matchId,
      { reason: 'other' },
      at(AFTER + 4),
    )
    expect(replay.version).toBe(a.version)
    await expect(
      m.appealResultDispute(t.db, admin(host), matchId, { reason: 'other' }, at(AFTER + 4)),
    ).rejects.toMatchObject({ problemCode: 'appeal_not_allowed' })
    const [appealNote] = await outbox('match.result_dispute_appealed', disputeId)
    expect(appealNote!.params).toMatchObject({ appealedByClubId: guest.id, reason: 'new_evidence' })
    expect(await outbox('match.result_dispute_appealed', disputeId)).toHaveLength(1)
    // The window passing does not finalize an appealed dispute.
    expect((await m.getClubMatch(t.db, admin(host), matchId, at(AFTER + 200))).status).toBe(
      'confirmed',
    )

    const v = await decideResultDispute(
      t.db,
      OP,
      disputeId,
      { verdict: 'result', outcome: 'played', reason: 'event_evidence' },
      at(AFTER + 201),
    )
    expect(v).toMatchObject({
      status: 'final',
      match: { status: 'played' },
      decision: { round: 2, hostScore: null, guestScore: null },
    })
    expect(v.decisions.map((d) => d.round)).toEqual([1, 2])
    const [note] = (await outbox('match.result_dispute_decided', disputeId)).filter(
      (e) => (e.params as { round: number }).round === 2,
    )
    expect(note!.params).toMatchObject({ appealClosesAt: null })
    // A replay of the final decision answers the final state.
    expect(
      (
        await decideResultDispute(
          t.db,
          OP,
          disputeId,
          { verdict: 'result', outcome: 'played', reason: 'event_evidence' },
          at(AFTER + 202),
        )
      ).version,
    ).toBe(v.version)
    await expect(
      m.appealResultDispute(t.db, admin(host), matchId, { reason: 'other' }, at(AFTER + 202)),
    ).rejects.toMatchObject({ problemCode: 'appeal_not_allowed' })
  })
})

describe('void', () => {
  test('a void closes the match as `voided`: deposit refunded, no reputation effect', async () => {
    const { matchId, disputeId } = await disputed({ checkins: false })
    const [hostBefore, guestBefore] = [await reputation(host.id), await reputation(guest.id)]
    await decideResultDispute(
      t.db,
      OP,
      disputeId,
      { verdict: 'void', reason: 'insufficient_evidence' },
      at(AFTER + 2),
    )
    const closed = await m.getClubMatch(t.db, admin(host), matchId, at(AFTER + 2 + 72))
    expect(closed.status).toBe('voided')
    expect(closed.result?.confirmedAt ?? null).toBeNull()
    const obligations = await t.raw
      .select()
      .from(settlementObligations)
      .where(eq(settlementObligations.matchId, matchId))
    expect(obligations).toHaveLength(1)
    expect(obligations[0]).toMatchObject({ reason: 'result_voided', amount: 100_000 })
    expect(await reputation(host.id)).toEqual(hostBefore)
    expect(await reputation(guest.id)).toEqual(guestBefore)
    expect(await outbox('match.voided', disputeId)).toHaveLength(1)
    // Terminal: nothing else happens to it.
    await expect(
      m.confirmMatchResult(t.db, admin(guest), matchId, at(AFTER + 80)),
    ).rejects.toMatchObject({
      problemCode: expect.any(String),
    })
  })
})

describe('races', () => {
  test('an operator decision and a late confirmation: exactly one wins, consistently', async () => {
    for (let i = 0; i < 4; i++) {
      const { matchId, disputeId } = await disputed({ checkins: false })
      const [decide, confirm] = await Promise.allSettled([
        decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 2)),
        m.confirmMatchResult(t.db, admin(host), matchId, at(AFTER + 2)),
      ])
      const [row] = await t.raw
        .select()
        .from(resultDisputes)
        .where(eq(resultDisputes.id, disputeId))
      const match = await m.getClubMatch(t.db, admin(host), matchId, at(AFTER + 2))
      if (confirm.status === 'fulfilled') {
        // The clubs agreed first: settled, the decision refused.
        expect(row!.status).toBe('settled')
        expect(match.status).toBe('no_show_host')
        expect(decide).toMatchObject({
          status: 'rejected',
          reason: { problemCode: 'dispute_not_open' },
        })
      } else {
        expect(row!.status).toBe('decided')
        expect(match.status).toBe('confirmed')
        expect(confirm.reason).toMatchObject({ problemCode: 'result_under_review' })
        expect(decide.status).toBe('fulfilled')
      }
      const log = await eventsOf(matchId)
      expect(log.filter((e) => e.code.startsWith('result_dispute_')).length).toBe(2)
      expect(foldResultDispute(log)?.version).toBe(row!.version)
    }
  })

  test('concurrent identical decisions record one decision', async () => {
    const { disputeId } = await disputed({ checkins: false })
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 2)),
      ),
    )
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true)
    const decisions = await t.raw
      .select()
      .from(resultDisputeDecisions)
      .where(eq(resultDisputeDecisions.disputeId, disputeId))
    expect(decisions).toHaveLength(1)
    expect(await outbox('match.result_dispute_decided', disputeId)).toHaveLength(1)
  })

  test('appeals racing from both sides: one appeal', async () => {
    const { matchId, disputeId } = await disputed({ checkins: false })
    await decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 2))
    const [a, b] = await Promise.allSettled([
      m.appealResultDispute(t.db, admin(host), matchId, { reason: 'other' }, at(AFTER + 3)),
      m.appealResultDispute(t.db, admin(guest), matchId, { reason: 'other' }, at(AFTER + 3)),
    ])
    expect([a.status, b.status].sort()).toEqual(['fulfilled', 'rejected'])
    expect(await outbox('match.result_dispute_appealed', disputeId)).toHaveLength(1)
  })
})

describe('the database walls', () => {
  test('the decision log is append-only, even for the parties', async () => {
    const { disputeId } = await disputed({ checkins: false })
    await decideResultDispute(t.db, OP, disputeId, playedResult, at(AFTER + 2))
    for (const q of [
      sql`update result_dispute_decisions set note = 'changed' where dispute_id = ${disputeId}`,
      sql`delete from result_dispute_decisions where dispute_id = ${disputeId}`,
    ]) {
      await expect(withClub(t.db, admin(host), (tx) => tx.execute(q))).rejects.toThrow()
    }
    const [d] = await t.raw
      .select()
      .from(resultDisputeDecisions)
      .where(eq(resultDisputeDecisions.disputeId, disputeId))
    expect(d!.note).toBeNull()
  })

  test('the scanning role reads ids and deadlines only', async () => {
    await expect(
      withMatchSystem(t.db, (tx) =>
        tx.execute(sql`select host_claim_outcome from result_disputes limit 1`),
      ),
    ).rejects.toThrow()
    await expect(
      withMatchSystem(t.db, (tx) =>
        tx.execute(sql`select note from result_dispute_decisions limit 1`),
      ),
    ).rejects.toThrow()
    const r = await withMatchSystem(t.db, (tx) =>
      tx.execute(sql`select count(*)::int as n from result_disputes where status = 'open'`),
    )
    expect(firstRow<{ n: number }>(r).n).toBeGreaterThanOrEqual(0)
  })

  test('CHECKs refuse impossible states', async () => {
    const { disputeId } = await disputed({ checkins: false })
    for (const set of [
      sql`status = 'decided'`,
      sql`status = 'final'`,
      sql`appeal_closes_at = now()`,
      sql`guest_claim_host_score = 1`,
      sql`version = 0`,
      sql`status = 'nope'`,
    ]) {
      await expect(
        t.raw.execute(sql`update result_disputes set ${set} where id = ${disputeId}`),
      ).rejects.toThrow()
    }
    const [row] = await t.raw.select().from(resultDisputes).where(eq(resultDisputes.id, disputeId))
    expect(row!.status).toBe('open')
  })
})
