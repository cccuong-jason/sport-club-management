/** Behaviour of repositories against real Postgres: money atomicity, membership rules, votes. */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import * as repos from '../src/repositories'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
let club: string
let admin: string
let m: string[]

const adminCtx = () => ctxOf(club, admin, 'admin')
const member = (i: number) => ctxOf(club, m[i]!, 'member')

async function newMatch(fee = 120_000) {
  return repos.createEvent(t.db, adminCtx(), {
    title: 'Friendly',
    type: 'match',
    date: '2026-05-10',
    startTime: '19:00',
    endTime: '21:00',
    location: 'Chao Lua pitch',
    matchFee: fee,
  })
}

async function ledgerCount() {
  const r = await t.raw.execute(
    sql`select count(*)::int as n from fund_transactions where club_id = ${club}`,
  )
  return (r.rows[0] as { n: number }).n
}

beforeAll(async () => {
  t = await createTestDb()
  admin = await seedUser(t, 'Admin')
  club = await seedClub(t, 'Saigon FC', admin)
  m = []
  for (const n of ['An', 'Binh', 'Chi', 'Dung']) {
    const id = await seedUser(t, n)
    await seedMember(t, club, id)
    m.push(id)
  }
})

afterAll(async () => {
  await t?.close()
})

describe('match payments', () => {
  test('confirm writes one ledger entry and settles the payment atomically', async () => {
    const match = await newMatch()
    await repos.reportMatchPayment(t.db, member(0), match.id, {
      amount: 120_000,
      reference: 'MB 123',
    })
    const { payments } = await repos.listMatchPayments(t.db, adminCtx(), match.id)
    const before = await ledgerCount()
    const results = await Promise.allSettled([
      repos.confirmMatchPayment(t.db, adminCtx(), payments[0]!.id),
      repos.confirmMatchPayment(t.db, adminCtx(), payments[0]!.id),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(await ledgerCount()).toBe(before + 1)
    const after = await repos.listMatchPayments(t.db, adminCtx(), match.id)
    expect(after.payments[0]).toMatchObject({ status: 'paid', amount: 120_000 })
    await expect(
      repos.reportMatchPayment(t.db, member(0), match.id, { amount: 1 }),
    ).rejects.toMatchObject({ code: 'conflict' })
  })

  test('members cannot confirm; rejected payments can be re-reported', async () => {
    const match = await newMatch()
    await repos.reportMatchPayment(t.db, member(1), match.id, { amount: 120_000 })
    const { payments } = await repos.listMatchPayments(t.db, adminCtx(), match.id)
    await expect(repos.confirmMatchPayment(t.db, member(1), payments[0]!.id)).rejects.toMatchObject(
      {
        code: 'forbidden',
      },
    )
    await repos.rejectMatchPayment(t.db, adminCtx(), payments[0]!.id, 'Transfer not found')
    await repos.reportMatchPayment(t.db, member(1), match.id, {
      amount: 120_000,
      reference: 'again',
    })
    const again = await repos.listMatchPayments(t.db, adminCtx(), match.id)
    expect(again.payments[0]).toMatchObject({ status: 'pending', adminNote: null })
  })

  test('the database refuses a paid status without a ledger entry', async () => {
    const match = await newMatch()
    await repos.reportMatchPayment(t.db, member(2), match.id, { amount: 120_000 })
    await expect(
      t.raw.execute(sql`update match_payments set status = 'paid' where match_id = ${match.id}`),
    ).rejects.toThrow()
  })

  test('training sessions do not take match payments', async () => {
    const training = await repos.createEvent(t.db, adminCtx(), {
      title: 'Training',
      type: 'training',
      date: '2026-05-11',
      startTime: '18:00',
      endTime: '19:30',
      location: 'Pitch',
    })
    await expect(
      repos.reportMatchPayment(t.db, member(0), training.id, { amount: 1000 }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
  })
})

describe('dues and fines', () => {
  test('monthly fund creates a record per active member; paying is once and atomic', async () => {
    const { requestId, members } = await repos.createMonthlyFund(t.db, adminCtx(), {
      title: 'May fund',
      amount: 150_000,
    })
    expect(members).toBe(5)
    const [req] = (await repos.listPaymentRequests(t.db, adminCtx(), 'monthly')).filter(
      (r) => r.id === requestId,
    )
    const rec = req!.records.find((r) => r.userId === m[0])!
    const before = await ledgerCount()
    await repos.markRecordPaid(t.db, adminCtx(), rec.id)
    await expect(repos.markRecordPaid(t.db, adminCtx(), rec.id)).rejects.toMatchObject({
      code: 'conflict',
    })
    expect(await ledgerCount()).toBe(before + 1)
    const dues = await repos.myOpenDues(t.db, member(0))
    expect(dues.map((d) => d.recordId)).not.toContain(rec.id)
  })

  test('penalties default to a 7-day due date and can be waived', async () => {
    const { recordId } = await repos.assignPenalty(t.db, adminCtx(), {
      userId: m[3]!,
      amount: 20_000,
      reason: 'No-show',
    })
    const dues = await repos.myOpenDues(t.db, member(3))
    const due = dues.find((d) => d.recordId === recordId)!
    const days = (new Date(due.dueDate!).getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(5.5)
    expect(days).toBeLessThan(7.5)
    await repos.waiveRecord(t.db, adminCtx(), recordId)
    await expect(repos.markRecordPaid(t.db, adminCtx(), recordId)).rejects.toMatchObject({
      code: 'conflict',
    })
  })

  test('summary sums bigint VND exactly', async () => {
    await repos.addTransaction(t.db, adminCtx(), {
      type: 'expense',
      amount: 1_500_000,
      reason: 'Pitch',
    })
    const s = await repos.fundSummary(t.db, adminCtx())
    expect(s.balance).toBe(s.totalIn - s.totalOut)
    expect(Number.isSafeInteger(s.totalIn)).toBe(true)
    expect(s.topContributors[0]?.total).toBeGreaterThan(0)
  })

  test('amounts must be positive whole VND', async () => {
    for (const amount of [0, -1, 1.5, Number.NaN]) {
      await expect(
        repos.addTransaction(t.db, adminCtx(), { type: 'expense', amount }),
      ).rejects.toMatchObject({ code: 'validation_failed' })
    }
  })
})

describe('membership', () => {
  test('the last active admin cannot be demoted, deactivated, removed or leave', async () => {
    await expect(repos.setMemberRole(t.db, adminCtx(), admin, 'member')).rejects.toMatchObject({
      code: 'conflict',
    })
    await expect(repos.setMemberStatus(t.db, adminCtx(), admin, 'inactive')).rejects.toMatchObject({
      code: 'conflict',
    })
    await expect(repos.removeMember(t.db, adminCtx(), admin)).rejects.toMatchObject({
      code: 'conflict',
    })
    await expect(repos.requestLeave(t.db, adminCtx())).rejects.toMatchObject({ code: 'conflict' })
    await repos.setMemberRole(t.db, adminCtx(), m[0]!, 'admin')
    await repos.setMemberRole(t.db, adminCtx(), m[0]!, 'member')
  })

  test('removing a member does what an approved leave request does', async () => {
    const own = await seedUser(t, 'Captain')
    const c = await seedClub(t, 'Can Tho FC', own)
    const boss = ctxOf(c, own, 'admin')
    const mates = await Promise.all(['Mate 1', 'Mate 2'].map((n) => seedUser(t, n)))
    for (const id of mates) await seedMember(t, c, id)
    const [removed, left] = (await Promise.all(['Removed', 'Left'].map((n) => seedUser(t, n)))) as [
      string,
      string,
    ]
    const match = await repos.createEvent(t.db, boss, {
      title: 'Ahead',
      type: 'match',
      date: '2030-05-10',
      startTime: '19:00',
      endTime: '21:00',
      location: 'Pitch 7',
    })
    for (const id of [removed, left]) {
      await seedMember(t, c, id)
      const self = ctxOf(c, id)
      const first = id === removed ? own : removed
      const paid = await repos.assignPenalty(t.db, boss, {
        userId: id,
        amount: 50_000,
        reason: 'Late',
      })
      await repos.markRecordPaid(t.db, boss, paid.recordId)
      await repos.assignPenalty(t.db, boss, { userId: id, amount: 20_000, reason: 'Card' })
      await repos.setRsvp(t.db, self, match.id, 'yes')
      await repos.markAttendance(t.db, boss, match.id, id, 'present')
      await repos.submitVote(t.db, self, match.id, { first, second: mates[0]!, third: mates[1]! })
      // The role goes with the membership.
      await repos.setMemberRole(t.db, boss, id, 'admin')
    }

    const kept = async (id: string) => {
      const rows = async (table: string, column: string) =>
        (
          await t.raw.execute(
            sql`select to_jsonb(x) as row from ${sql.identifier(table)} x where club_id = ${c} and ${sql.identifier(column)} = ${id} order by id`,
          )
        ).rows
      return {
        ledger: await rows('fund_transactions', 'member_id'),
        dues: await rows('payment_records', 'user_id'),
        fines: await rows('payment_requests', 'target_user_id'),
        answers: await rows('rsvps', 'user_id'),
        attendance: await rows('attendance', 'user_id'),
        votes: await rows('votes', 'voter_id'),
      }
    }
    const before = [await kept(removed), await kept(left)]
    expect(Object.values(before[0]!).map((r) => r.length)).toEqual([1, 2, 2, 1, 1, 1])

    await repos.removeMember(t.db, boss, removed)
    await repos.requestLeave(t.db, ctxOf(c, left, 'admin'))
    await repos.approveLeave(t.db, boss, left)
    expect([await kept(removed), await kept(left)]).toEqual(before)

    for (const id of [removed, left]) {
      const r = await repos.resolveClubContext(t.db, { userId: id }, c)
      expect(r).toMatchObject({ ctx: null, memberships: [] })
      await expect(repos.getMember(t.db, boss, id)).rejects.toMatchObject({ code: 'not_found' })
    }
    await expect(repos.removeMember(t.db, boss, removed)).rejects.toMatchObject({
      code: 'not_found',
    })
    // What they paid stays, with their name; the open fine can still be settled.
    const ledger = await repos.listTransactions(t.db, boss)
    expect(ledger.map((x) => [x.memberName, x.amount]).sort()).toEqual([
      ['Left', 50_000],
      ['Removed', 50_000],
    ])
    const fines = (await repos.listPaymentRequests(t.db, boss, 'penalty')).flatMap((r) => r.records)
    const open = fines.find((r) => r.userId === removed && r.status === 'unpaid')!
    expect(open.name).toBe('Removed')
    await repos.markRecordPaid(t.db, boss, open.id)
    // Lists of the people in the club no longer have them.
    const sheet = await repos.getAttendanceSheet(t.db, boss, match.id)
    expect(sheet.map((r) => r.name)).toEqual(['Captain', 'Mate 1', 'Mate 2'])

    // Invited again, they are a plain member and find their own past.
    await seedMember(t, c, removed)
    expect((await repos.getMember(t.db, boss, removed)).role).toBe('member')
  })

  test('removing: the last admin stays, and an admin of another team cannot', async () => {
    const [first, second, stranger] = (await Promise.all(
      ['First', 'Second', 'Stranger'].map((n) => seedUser(t, n)),
    )) as [string, string, string]
    const c = await seedClub(t, 'Hue FC', first)
    const other = await seedClub(t, 'Vinh FC', stranger)
    await seedMember(t, c, second)
    await repos.setMemberRole(t.db, ctxOf(c, first, 'admin'), second, 'admin')
    await expect(
      repos.removeMember(t.db, ctxOf(other, stranger, 'admin'), second),
    ).rejects.toMatchObject({ code: 'not_found' })
    await expect(repos.removeMember(t.db, ctxOf(c, second), first)).rejects.toMatchObject({
      code: 'forbidden',
    })
    // Two admins who remove each other at once: one of them stays.
    const both = await Promise.allSettled([
      repos.removeMember(t.db, ctxOf(c, first, 'admin'), second),
      repos.removeMember(t.db, ctxOf(c, second, 'admin'), first),
    ])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const admins = await t.raw.execute(
      sql`select count(*)::int as n from club_members where club_id = ${c} and role = 'admin' and status = 'active'`,
    )
    expect(admins.rows).toEqual([{ n: 1 }])
  })

  test('saving nothing new is no error', async () => {
    const profile = await repos.getOwnProfile(t.db, { userId: m[0]! })
    expect(await repos.updateOwnProfile(t.db, { userId: m[0]! }, {})).toEqual(profile)
    expect(await repos.updateOwnProfile(t.db, { userId: m[0]! }, { name: undefined })).toEqual(
      profile,
    )
    await repos.updateMemberProfile(t.db, adminCtx(), m[0]!, { name: ' ' })
    expect(await repos.getOwnProfile(t.db, { userId: m[0]! })).toEqual(profile)
    await repos.updateClub(t.db, adminCtx(), {})
    await repos.updateClub(t.db, adminCtx(), { name: undefined })
    // Still not anybody's to call.
    await expect(repos.updateClub(t.db, member(0), {})).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      repos.updateMemberProfile(t.db, adminCtx(), await seedUser(t, 'Nobody'), {}),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  test('members cannot do admin things', async () => {
    await expect(repos.setMemberRole(t.db, member(0), m[0]!, 'admin')).rejects.toMatchObject({
      code: 'forbidden',
    })
    await expect(
      repos.addMemberByEmail(t.db, member(0), { name: 'x', email: 'x@example.test' }),
    ).rejects.toMatchObject({ code: 'forbidden' })
  })

  test('leave requests expire after 7 days', async () => {
    const u = await seedUser(t, 'Leaver')
    await seedMember(t, club, u)
    await repos.requestLeave(t.db, ctxOf(club, u))
    let r = await repos.resolveClubContext(t.db, { userId: u })
    expect(r.ctx).toBeNull()
    expect(r.memberships[0]?.status).toBe('leaving')
    await t.raw.execute(
      sql`update club_members set leave_requested_at = now() - interval '8 days' where user_id = ${u}`,
    )
    r = await repos.resolveClubContext(t.db, { userId: u })
    expect(r.memberships).toEqual([])
  })

  test('one club per sport; joining a public club is pending until approved', async () => {
    const founder = await seedUser(t, 'Founder')
    const { clubId } = await repos.createClub(
      t.db,
      { userId: founder },
      {
        name: 'Hanoi Futsal',
        sport: 'futsal',
      },
    )
    await expect(
      repos.createClub(t.db, { userId: founder }, { name: 'Another', sport: 'futsal' }),
    ).rejects.toMatchObject({ code: 'conflict' })
    const found = await repos.searchPublicClubs(t.db, { userId: m[0]! }, { query: 'futsal' })
    expect(found.map((c) => c.id)).toContain(clubId)
    await repos.requestToJoin(t.db, { userId: m[0]! }, clubId)
    const r = await repos.resolveClubContext(t.db, { userId: m[0]! }, clubId)
    expect(r.ctx?.clubId).toBe(club) // still acting in the active club, not the pending one
    const pending = await repos.listMembers(t.db, ctxOf(clubId, founder, 'admin'), {
      statuses: ['pending_approval'],
    })
    expect(pending.map((p) => p.userId)).toEqual([m[0]])
  })

  test('admins see contact details; members do not', async () => {
    // VN mobiles are stored in E.164 (ADR 0041).
    await repos.updateOwnProfile(t.db, { userId: m[1]! }, { phoneNumber: '0900000000' })
    expect((await repos.getMember(t.db, adminCtx(), m[1]!)).phoneNumber).toBe('+84900000000')
    expect((await repos.getMember(t.db, member(1), m[1]!)).phoneNumber).toBe('+84900000000')
    expect((await repos.getMember(t.db, member(2), m[1]!)).phoneNumber).toBeNull()
    const list = await repos.listMembers(t.db, adminCtx())
    expect(Object.keys(list[0]!)).not.toContain('email')
  })
})

describe('MVP votes and standings', () => {
  test('ballots: three different active members, not yourself, once', async () => {
    const match = await newMatch()
    await expect(
      repos.submitVote(t.db, member(0), match.id, { first: m[0]!, second: m[1]!, third: m[2]! }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(
      repos.submitVote(t.db, member(0), match.id, { first: m[1]!, second: m[1]!, third: m[2]! }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await repos.submitVote(t.db, member(0), match.id, { first: m[1]!, second: m[2]!, third: admin })
    await repos.submitVote(t.db, member(1), match.id, { first: m[2]!, second: m[0]!, third: admin })
    await expect(
      repos.submitVote(t.db, member(0), match.id, { first: m[1]!, second: m[2]!, third: admin }),
    ).rejects.toMatchObject({ code: 'conflict' })
    expect(await repos.hasVoted(t.db, member(0), match.id)).toBe(true)

    const res = await repos.matchResults(t.db, member(3), match.id)
    expect(res.ballots).toBe(2)
    expect(res.ranking[0]).toMatchObject({ playerId: m[2], total: 5 })
    const raw = await t.raw.execute(
      sql`select selections_enc from votes where match_id = ${match.id}`,
    )
    expect(JSON.stringify(raw.rows)).not.toContain(m[1]!) // selections are encrypted at rest

    await expect(repos.ballotsForMatch(t.db, member(0), match.id)).rejects.toMatchObject({
      code: 'forbidden',
    })
    const audit = await repos.ballotsForMatch(t.db, adminCtx(), match.id)
    expect(audit).toHaveLength(2)
  })

  test('season standings combine MVP points and scaled attendance for active members', async () => {
    const season = await repos.createSeason(t.db, adminCtx(), {
      name: 'Season 2027',
      startDate: '2027-01-01',
      endDate: '2027-12-31',
    })
    const e = await repos.createEvent(t.db, adminCtx(), {
      title: 'New season match',
      type: 'match',
      date: '2027-02-01',
      startTime: '19:00',
      endTime: '21:00',
      location: 'Pitch',
      seasonId: season.id,
    })
    await repos.markAllAttendance(t.db, adminCtx(), e.id, 'present')
    await repos.submitVote(t.db, member(0), e.id, { first: m[3]!, second: m[1]!, third: m[2]! })
    const rows = await repos.seasonStandings(t.db, adminCtx(), season.id)
    const top = rows[0]!
    expect(top).toMatchObject({ userId: m[3], mvpPoints: 3, attendancePoints: 0.5, present: 1 })
    expect(top.total).toBe(3.5)
  })
})

describe('notifications', () => {
  test("'members' reaches active members of this club only", async () => {
    const pending = await seedUser(t, 'Pending')
    await seedMember(t, club, pending, 'pending_approval')
    const n = await repos.notify(t.db, adminCtx(), {
      to: 'members',
      messageKey: 'fundCreated',
      params: { title: 'May fund', amount: 200_000 },
    })
    expect(n).toBe(5) // admin + 4 active; the pending member gets nothing
    const mine = await repos.listMyNotifications(t.db, member(0))
    expect(mine.items[0]).toMatchObject({
      messageKey: 'fundCreated',
      params: { title: 'May fund', amount: 200_000 },
    })
    expect(mine.unread).toBeGreaterThan(0)
    await repos.markAllNotificationsRead(t.db, member(0))
    expect((await repos.listMyNotifications(t.db, member(0))).unread).toBe(0)
  })
})
