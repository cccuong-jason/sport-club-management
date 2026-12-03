/**
 * Club A can never read or write club B's data, through any repository.
 *
 * Every exported repository function must have a case in `cases` below; the
 * meta-test at the end fails when a new repository function is added without
 * one. A final test proves club B's rows are byte-for-byte unchanged after
 * club A has tried everything.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub, withUser } from '../src/db/client'
import { CLUB_OWNED_TABLES } from '../src/db/schema'
import * as repos from '../src/repositories'
import {
  countRows,
  createTestDb,
  firstRow,
  ctxOf,
  seedClub,
  seedMember,
  seedUser,
  type TestDb,
} from './helpers/db'

let t: TestDb

type Club = {
  id: string
  admin: string
  m1: string
  m2: string
  m3: string
  outsider: string
  seasonId: string
  trainingId: string
  matchId: string
  paymentId: string
  monthlyRecordId: string
  penaltyRecordId: string
  notificationId: string
}
let A: Club
let B: Club

const adminCtx = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const memberCtx = (c: Club) => ctxOf(c.id, c.m1, 'member')

async function seed(name: string): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  const id = await seedClub(t, `${name} FC`, admin)
  const [m1, m2, m3, outsider] = await Promise.all(
    ['M1', 'M2', 'M3', 'Pending'].map((n) => seedUser(t, `${name}${n}`)),
  )
  for (const m of [m1!, m2!, m3!]) await seedMember(t, id, m)
  await seedMember(t, id, outsider!, 'pending_approval')
  const admin_ = ctxOf(id, admin, 'admin')
  const member = ctxOf(id, m1!, 'member')

  const season = await repos.createSeason(t.db, admin_, {
    name: `${name} 2026`,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
  })
  const training = await repos.createEvent(t.db, admin_, {
    title: `${name} training`,
    type: 'training',
    date: '2026-03-01',
    startTime: '18:00',
    endTime: '20:00',
    location: 'Pitch A',
    seasonId: season.id,
  })
  const match = await repos.createEvent(t.db, admin_, {
    title: `${name} match`,
    type: 'match',
    date: '2026-03-08',
    startTime: '18:00',
    endTime: '20:00',
    location: 'Pitch B',
    seasonId: season.id,
    matchFee: 100_000,
  })
  await repos.setRsvp(t.db, member, training.id, 'yes')
  await repos.markAttendance(t.db, admin_, training.id, m1!, 'present')
  await repos.submitVote(t.db, member, match.id, { first: admin, second: m2!, third: m3! })
  await repos.reportMatchPayment(t.db, member, match.id, { amount: 100_000, reference: 'CK123' })
  const payments = await repos.listMatchPayments(t.db, admin_, match.id)
  await repos.addTransaction(t.db, admin_, {
    type: 'expense',
    amount: 500_000,
    reason: 'Pitch rental',
  })
  await repos.createMonthlyFund(t.db, admin_, { title: 'March fund', amount: 200_000 })
  await repos.assignPenalty(t.db, admin_, { userId: m2!, amount: 50_000, reason: 'Late' })
  const monthly = await repos.listPaymentRequests(t.db, admin_, 'monthly')
  const penalties = await repos.listPaymentRequests(t.db, admin_, 'penalty')
  await repos.notify(t.db, admin_, { to: 'members', messageKey: 'test', params: { name } })
  const notes = await repos.listMyNotifications(t.db, member)

  return {
    id,
    admin,
    m1: m1!,
    m2: m2!,
    m3: m3!,
    outsider: outsider!,
    seasonId: season.id,
    trainingId: training.id,
    matchId: match.id,
    paymentId: payments.payments[0]!.id,
    monthlyRecordId: monthly[0]!.records.find((r) => r.userId === m1)!.id,
    penaltyRecordId: penalties[0]!.records[0]!.id,
    notificationId: notes.items[0]!.id,
  }
}

/** md5 of every club-owned row of a club, as superuser. */
async function fingerprint(clubId: string) {
  const out: Record<string, string> = {}
  for (const table of [...CLUB_OWNED_TABLES, 'clubs']) {
    const col = table === 'clubs' ? 'id' : 'club_id'
    const r = await t.raw.execute(
      sql.raw(
        `select coalesce(md5(string_agg(x::text, '|' order by x.id)), '') as h, count(*)::int as n from ${table} x where ${col} = '${clubId}'`,
      ),
    )
    const row = r.rows[0] as { h: string; n: number }
    out[table] = `${row.n}:${row.h}`
  }
  return out
}

let bBefore: Record<string, string>

beforeAll(async () => {
  t = await createTestDb()
  A = await seed('Alpha')
  B = await seed('Bravo')
  bBefore = await fingerprint(B.id)
})

afterAll(async () => {
  await t?.close()
})

const notFound = { code: 'not_found' }

/** A's admin (or member) aiming at B's ids. Each case must fail or return nothing of B. */
const cases: Record<string, () => Promise<void>> = {
  // ---- attendance
  getAttendanceSheet: async () => {
    await expect(repos.getAttendanceSheet(t.db, adminCtx(A), B.trainingId)).rejects.toMatchObject(
      notFound,
    )
    const own = await repos.getAttendanceSheet(t.db, adminCtx(A), A.trainingId)
    expect(own.map((r) => r.userId)).not.toContain(B.m1)
  },
  markAttendance: async () => {
    await expect(
      repos.markAttendance(t.db, adminCtx(A), B.trainingId, B.m1, 'absent'),
    ).rejects.toMatchObject(notFound)
    // B's member on A's event is also refused.
    await expect(
      repos.markAttendance(t.db, adminCtx(A), A.trainingId, B.m1, 'present'),
    ).rejects.toMatchObject(notFound)
  },
  markAllAttendance: async () => {
    await expect(
      repos.markAllAttendance(t.db, adminCtx(A), B.trainingId, 'absent'),
    ).rejects.toMatchObject(notFound)
    const r = await repos.markAllAttendance(t.db, adminCtx(A), A.trainingId, 'present')
    expect(r.marked).toBe(4) // A's admin + 3 active members; never B's, never pending
  },
  recentEventAttendance: async () => {
    const r = await repos.recentEventAttendance(t.db, adminCtx(A), { now: new Date('2027-01-01') })
    expect(r.map((e) => e.eventId).sort()).toEqual([A.trainingId, A.matchId].sort())
  },
  attendanceReport: async () => {
    const r = await repos.attendanceReport(t.db, adminCtx(A))
    expect(r.rows.map((x) => x.userId).sort()).toEqual([A.admin, A.m1, A.m2, A.m3].sort())
    expect(r.events).toBe(2)
  },

  // ---- clubs
  resolveClubContext: async () => {
    const r = await repos.resolveClubContext(t.db, { userId: A.m1 }, B.id)
    expect(r.ctx?.clubId).toBe(A.id)
    expect(r.memberships.map((m) => m.clubId)).toEqual([A.id])
    const pending = await repos.resolveClubContext(t.db, { userId: A.outsider })
    expect(pending.ctx).toBeNull()
  },
  createClub: async () => {
    const outsider = await seedUser(t, 'Founder')
    const { clubId } = await repos.createClub(
      t.db,
      { userId: outsider },
      { name: 'New FC', sport: 'futsal' },
    )
    expect(await countRows(t, 'club_members', clubId)).toBe(1)
  },
  searchPublicClubs: async () => {
    await t.raw.execute(sql`update clubs set is_public = false where id = ${B.id}`)
    const r = await repos.searchPublicClubs(t.db, { userId: A.m1 }, { query: 'Bravo' })
    expect(r).toEqual([])
    await t.raw.execute(sql`update clubs set is_public = true where id = ${B.id}`)
    bBefore = await fingerprint(B.id) // updated_at changed; re-baseline
  },
  requestToJoin: async () => {
    // A user already in a football club cannot join another football club.
    await expect(repos.requestToJoin(t.db, { userId: A.m1 }, B.id)).rejects.toMatchObject({
      code: 'conflict',
    })
    await expect(
      repos.requestToJoin(t.db, { userId: A.m1 }, '00000000-0000-4000-8000-000000000000'),
    ).rejects.toMatchObject(notFound)
  },
  getClub: async () => {
    const c = await repos.getClub(t.db, memberCtx(A))
    expect(c.id).toBe(A.id)
    expect(c.inviteCode).toBeNull() // members do not see the invite code
  },
  updateClub: async () => {
    await repos.updateClub(t.db, adminCtx(A), { description: 'Alpha only' })
    // There is no way to name club B: the context is the only target.
  },

  // ---- seasons, events, RSVP
  createSeason: async () => {
    const s = await repos.createSeason(t.db, adminCtx(A), {
      name: 'Alpha extra',
      startDate: '2027-01-01',
      endDate: '2027-06-30',
    })
    expect(await countRows(t, 'seasons', B.id)).toBe(1)
    expect(s.id).toBeTruthy()
  },
  listSeasons: async () => {
    const r = await repos.listSeasons(t.db, adminCtx(A))
    expect(r.map((s) => s.id)).not.toContain(B.seasonId)
  },
  getSeason: async () => {
    await expect(repos.getSeason(t.db, adminCtx(A), B.seasonId)).rejects.toMatchObject(notFound)
  },
  createEvent: async () => {
    await expect(
      repos.createEvent(t.db, adminCtx(A), {
        title: 'Sneaky',
        type: 'training',
        date: '2026-04-01',
        startTime: '18:00',
        endTime: '19:00',
        location: 'Pitch X',
        seasonId: B.seasonId,
      }),
    ).rejects.toMatchObject(notFound)
  },
  listEvents: async () => {
    const r = await repos.listEvents(t.db, adminCtx(A))
    expect(r.map((e) => e.id).sort()).toEqual([A.trainingId, A.matchId].sort())
  },
  getEvent: async () => {
    await expect(repos.getEvent(t.db, memberCtx(A), B.matchId)).rejects.toMatchObject(notFound)
  },
  setRsvp: async () => {
    await expect(repos.setRsvp(t.db, memberCtx(A), B.trainingId, 'no')).rejects.toMatchObject(
      notFound,
    )
  },
  listRsvps: async () => {
    expect(await repos.listRsvps(t.db, adminCtx(A), B.trainingId)).toEqual([])
  },
  setRsvpOpen: async () => {
    await expect(repos.setRsvpOpen(t.db, adminCtx(A), B.trainingId, false)).rejects.toMatchObject(
      notFound,
    )
  },

  // ---- funds
  addTransaction: async () => {
    await expect(
      repos.addTransaction(t.db, adminCtx(A), {
        type: 'contribution',
        amount: 1000,
        memberId: B.m1,
      }),
    ).rejects.toMatchObject(notFound)
  },
  listTransactions: async () => {
    const r = await repos.listTransactions(t.db, adminCtx(A))
    expect(
      r.every((x) => x.memberId === null || [A.admin, A.m1, A.m2, A.m3].includes(x.memberId)),
    ).toBe(true)
    expect(r.some((x) => x.reason === 'Pitch rental')).toBe(true)
    expect(r.length).toBeLessThanOrEqual(await countRows(t, 'fund_transactions', A.id))
  },
  fundSummary: async () => {
    const s = await repos.fundSummary(t.db, adminCtx(A))
    expect(s.topContributors.map((c) => c.userId)).not.toContain(B.m1)
    const [{ n } = { n: 0 }] = (
      await t.raw.execute(
        sql`select coalesce(sum(amount) filter (where type='expense'),0)::bigint::text as n from fund_transactions where club_id = ${A.id}`,
      )
    ).rows as Array<{ n: string }>
    expect(s.totalOut).toBe(Number(n))
  },
  createMonthlyFund: async () => {
    const r = await repos.createMonthlyFund(t.db, adminCtx(A), {
      title: 'April fund',
      amount: 200_000,
    })
    expect(r.members).toBe(4)
  },
  assignPenalty: async () => {
    await expect(
      repos.assignPenalty(t.db, adminCtx(A), { userId: B.m1, amount: 10_000, reason: 'x' }),
    ).rejects.toMatchObject(notFound)
  },
  markRecordPaid: async () => {
    await expect(repos.markRecordPaid(t.db, adminCtx(A), B.monthlyRecordId)).rejects.toMatchObject(
      notFound,
    )
  },
  waiveRecord: async () => {
    await expect(repos.waiveRecord(t.db, adminCtx(A), B.penaltyRecordId)).rejects.toMatchObject(
      notFound,
    )
  },
  listPaymentRequests: async () => {
    const r = await repos.listPaymentRequests(t.db, adminCtx(A), 'monthly')
    const userIds = r.flatMap((x) => x.records.map((rec) => rec.userId))
    expect(userIds).not.toContain(B.m1)
  },
  myOpenDues: async () => {
    const r = await repos.myOpenDues(t.db, memberCtx(A))
    expect(r.map((d) => d.recordId)).not.toContain(B.monthlyRecordId)
  },

  // ---- match payments
  reportMatchPayment: async () => {
    await expect(
      repos.reportMatchPayment(t.db, memberCtx(A), B.matchId, { amount: 100_000 }),
    ).rejects.toMatchObject(notFound)
  },
  confirmMatchPayment: async () => {
    await expect(repos.confirmMatchPayment(t.db, adminCtx(A), B.paymentId)).rejects.toMatchObject(
      notFound,
    )
  },
  rejectMatchPayment: async () => {
    await expect(repos.rejectMatchPayment(t.db, adminCtx(A), B.paymentId)).rejects.toMatchObject(
      notFound,
    )
  },
  listMatchPayments: async () => {
    await expect(repos.listMatchPayments(t.db, adminCtx(A), B.matchId)).rejects.toMatchObject(
      notFound,
    )
  },

  // ---- members
  listMembers: async () => {
    const r = await repos.listMembers(t.db, adminCtx(A))
    expect(r.map((m) => m.userId)).not.toContain(B.m1)
    expect(r).toHaveLength(5) // admin, 3 members, 1 pending
  },
  activeMemberIds: async () => {
    // Even if code passed the wrong club id inside A's transaction, RLS returns nothing.
    const ids = await withClub(t.db, adminCtx(A), (tx) => repos.activeMemberIds(tx, B.id))
    expect(ids).toEqual([])
  },
  assertActiveMembers: async () => {
    await expect(
      withClub(t.db, adminCtx(A), (tx) => repos.assertActiveMembers(tx, A.id, [A.m1, B.m1])),
    ).rejects.toMatchObject(notFound)
  },
  getMember: async () => {
    await expect(repos.getMember(t.db, adminCtx(A), B.m1)).rejects.toMatchObject(notFound)
    const peer = await repos.getMember(t.db, memberCtx(A), A.m2)
    expect(peer.email).toBeNull() // members do not see each other's contact details
    expect(peer.phoneNumber).toBeNull()
  },
  addMemberByEmail: async () => {
    // Adding an existing person creates a membership in A only.
    const before = await countRows(t, 'club_members', B.id)
    await repos.addMemberByEmail(t.db, adminCtx(A), { name: 'x', email: 'bravom2@example.test' })
    expect(await countRows(t, 'club_members', B.id)).toBe(before)
  },
  updateMemberProfile: async () => {
    await expect(
      repos.updateMemberProfile(t.db, adminCtx(A), B.m1, { name: 'Hacked' }),
    ).rejects.toMatchObject(notFound)
  },
  setMemberRole: async () => {
    await expect(repos.setMemberRole(t.db, adminCtx(A), B.m1, 'admin')).rejects.toMatchObject(
      notFound,
    )
  },
  setMemberStatus: async () => {
    await expect(repos.setMemberStatus(t.db, adminCtx(A), B.m1, 'inactive')).rejects.toMatchObject(
      notFound,
    )
  },
  removeMember: async () => {
    await expect(repos.removeMember(t.db, adminCtx(A), B.m1)).rejects.toMatchObject(notFound)
  },
  requestLeave: async () => {
    // Acts on the caller's own membership in the context club only.
    await repos.requestLeave(t.db, ctxOf(A.id, A.m3, 'member'))
  },
  approveLeave: async () => {
    await expect(repos.approveLeave(t.db, adminCtx(A), B.m1)).rejects.toMatchObject(notFound)
  },

  // ---- notifications
  notifyInTx: async () => {
    const n = await withClub(t.db, adminCtx(A), (tx) =>
      repos.notifyInTx(tx, A.id, { to: [A.m1, B.m1], messageKey: 'targeted' }),
    )
    expect(n).toBe(1) // B's member is filtered out
    // Writing into B from A's transaction is refused by RLS.
    await expect(
      withClub(t.db, adminCtx(A), (tx) =>
        repos.notifyInTx(tx, B.id, { to: 'members', messageKey: 'x' }),
      ),
    ).resolves.toBe(0)
  },
  notify: async () => {
    const before = await countRows(t, 'notifications', B.id)
    await repos.notify(t.db, adminCtx(A), { to: 'members', messageKey: 'alphaOnly' })
    expect(await countRows(t, 'notifications', B.id)).toBe(before)
  },
  listMyNotifications: async () => {
    const r = await repos.listMyNotifications(t.db, memberCtx(A))
    expect(r.items.map((n) => n.id)).not.toContain(B.notificationId)
  },
  markNotificationRead: async () => {
    await expect(
      repos.markNotificationRead(t.db, memberCtx(A), B.notificationId),
    ).rejects.toMatchObject(notFound)
    // Not someone else's in the same club either.
    const other = await repos.listMyNotifications(t.db, ctxOf(A.id, A.m2))
    await expect(
      repos.markNotificationRead(t.db, memberCtx(A), other.items[0]!.id),
    ).rejects.toMatchObject(notFound)
  },
  listNotificationsPage: async () => {
    const r = await repos.listNotificationsPage(t.db, memberCtx(A), { limit: 100 })
    expect(r.items.map((n) => n.id)).not.toContain(B.notificationId)
    // Club A's member pointed at club B (not a member there): RLS shows nothing.
    const cross = await repos.listNotificationsPage(t.db, ctxOf(B.id, A.m1), { limit: 100 })
    expect(cross.items).toEqual([])
    expect(cross.unread).toBe(0)
  },
  markAllNotificationsRead: async () => {
    await repos.markAllNotificationsRead(t.db, memberCtx(A))
    const other = await repos.listMyNotifications(t.db, ctxOf(A.id, A.m2))
    expect(other.unread).toBeGreaterThan(0) // only the caller's were marked
  },

  // ---- users (not club-owned, but must not leak across people)
  upsertUserFromIdentity: async () => {
    await expect(
      repos.upsertUserFromIdentity(t.db, {
        clerkId: 'attacker',
        email: 'bravom1@example.test',
        name: 'x',
      }),
    ).rejects.toMatchObject({ code: 'conflict' })
  },
  getUserIdByClerkId: async () => {
    expect(await repos.getUserIdByClerkId(t.db, 'clerk_BravoM1')).toBe(B.m1)
    expect(await repos.getUserIdByClerkId(t.db, 'nobody')).toBeNull()
  },
  getOwnProfile: async () => {
    const p = await repos.getOwnProfile(t.db, { userId: A.m1 })
    expect(p.id).toBe(A.m1)
  },
  updateOwnProfile: async () => {
    const p = await repos.updateOwnProfile(t.db, { userId: A.m1 }, { position: 'Striker' })
    expect(p.id).toBe(A.m1)
  },

  // ---- votes
  submitVote: async () => {
    await expect(
      repos.submitVote(t.db, ctxOf(A.id, A.m2), B.matchId, {
        first: B.m1,
        second: B.m2,
        third: B.m3,
      }),
    ).rejects.toMatchObject(notFound)
    await expect(
      repos.submitVote(t.db, ctxOf(A.id, A.m2), A.matchId, {
        first: B.m1,
        second: A.m1,
        third: A.m3,
      }),
    ).rejects.toMatchObject(notFound)
  },
  hasVoted: async () => {
    await expect(repos.hasVoted(t.db, memberCtx(A), B.matchId)).resolves.toBe(false)
  },
  matchResults: async () => {
    await expect(repos.matchResults(t.db, memberCtx(A), B.matchId)).rejects.toMatchObject(notFound)
  },
  ballotsForMatch: async () => {
    await expect(repos.ballotsForMatch(t.db, adminCtx(A), B.matchId)).rejects.toMatchObject(
      notFound,
    )
  },
  seasonStandings: async () => {
    await expect(repos.seasonStandings(t.db, adminCtx(A), B.seasonId)).rejects.toMatchObject(
      notFound,
    )
    const all = await repos.seasonStandings(t.db, adminCtx(A))
    expect(all.map((r) => r.userId)).not.toContain(B.m1)
  },
}

/** Exports that are not repositories (pure helpers). */
const NOT_REPOSITORIES = new Set(['assertId', 'assertVnd', 'todayInVietnam'])

describe('tenant isolation: club A versus club B', () => {
  for (const [name, run] of Object.entries(cases)) {
    test(name, run)
  }

  test('every exported repository function has an isolation case', () => {
    const exported = Object.entries(repos)
      .filter(([k, v]) => typeof v === 'function' && !NOT_REPOSITORIES.has(k))
      .map(([k]) => k)
      .sort()
    expect(Object.keys(cases).sort()).toEqual(exported)
  })

  test('RLS: as scm_app in club A, no club-owned table shows or accepts club B rows', async () => {
    for (const table of CLUB_OWNED_TABLES) {
      const visible = await withClub(t.db, adminCtx(A), (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${table} where club_id = '${B.id}'`)),
      )
      expect(firstRow<{ n: number }>(visible).n, `${table} leaks`).toBe(0)
      const own = await withClub(t.db, adminCtx(A), (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${table}`)),
      )
      expect(firstRow<{ n: number }>(own).n, `${table} own rows`).toBe(
        await countRows(t, table, A.id),
      )
    }
    await expect(
      withClub(t.db, adminCtx(A), (tx) =>
        tx.execute(
          sql`insert into fund_transactions (club_id, type, amount, occurred_on) values (${B.id}, 'expense', 1, '2026-01-01')`,
        ),
      ),
    ).rejects.toSatisfy((e: unknown) =>
      /row-level security/.test(String((e as { cause?: Error }).cause?.message)),
    )
    await expect(
      withClub(t.db, adminCtx(A), (tx) =>
        tx
          .execute(sql`update club_members set role = 'admin' where club_id = ${B.id}`)
          .then((r) => (r as { affectedRows?: number }).affectedRows),
      ),
    ).resolves.toBe(0)
  })

  test('RLS: with no club selected, club-owned tables are empty', async () => {
    for (const table of CLUB_OWNED_TABLES) {
      const r = await withUser(t.db, { userId: '00000000-0000-4000-8000-000000000001' }, (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${table}`)),
      )
      expect(firstRow<{ n: number }>(r).n, table).toBe(0)
    }
  })

  test("club B's rows are unchanged after all of the above", async () => {
    expect(await fingerprint(B.id)).toEqual(bBefore)
  })
})
