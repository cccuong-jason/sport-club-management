/**
 * What a person paid to clubs, after their account is gone (ADR 0069): the money, its date and its purpose stay,
 * nothing says who paid, open debts go, and nobody else's rows change.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { deleteOwnAccount, getAccountDeletionPreview } from '../src/account'
import { events } from '../src/db/schema'
import {
  addTransaction,
  assignPenalty,
  createMonthlyFund,
  fundSummary,
  listPaymentRequests,
  listTransactions,
  markRecordPaid,
  myOpenDues,
  waiveRecord,
} from '../src/repositories/funds'
import {
  confirmMatchPayment,
  listMatchPayments,
  rejectMatchPayment,
  reportMatchPayment,
} from '../src/repositories/match-payments'
import { approveLeave, requestLeave } from '../src/repositories/members'
import { deleteUserAccount } from '../src/venue-verification/repository'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const TABLES = ['fund_transactions', 'payment_requests', 'payment_records', 'match_payments']
type Row = Record<string, unknown> & { id: string }

/** Every payment row of a club, as the superuser sees it. */
async function rowsOf(club: string) {
  const out: Record<string, Row[]> = {}
  for (const table of TABLES)
    out[table] = (
      await t.raw.execute(
        sql`select * from ${sql.identifier(table)} where club_id = ${club} order by id`,
      )
    ).rows as Row[]
  return out
}
const totals = async (club: string, viewer: string) => {
  const { balance, totalIn, totalOut } = await fundSummary(t.db, ctxOf(club, viewer))
  return { balance, totalIn, totalOut }
}
const remove = (userId: string) => deleteOwnAccount(t.db, { userId })

/** A club with an admin, somebody who stays, and people who paid in every way there is. */
async function season(tag: string, leavers: string[]) {
  const admin = await seedUser(t, `${tag} Treasurer`)
  const stays = await seedUser(t, `${tag} Stays`)
  const club = await seedClub(t, `${tag} FC`, admin)
  const boss = ctxOf(club, admin, 'admin')
  await seedMember(t, club, stays)
  const ids: string[] = []
  for (const name of leavers) {
    ids.push(await seedUser(t, name))
    await seedMember(t, club, ids.at(-1)!)
  }
  const [match] = await t.raw
    .insert(events)
    .values({ clubId: club, type: 'match', title: 'Cup final', startsAt: new Date() })
    .returning({ id: events.id })
  const paid = await createMonthlyFund(t.db, boss, { title: 'Dues June', amount: 200_000 })
  await createMonthlyFund(t.db, boss, { title: 'Dues July', amount: 210_000 })
  const june = (await listPaymentRequests(t.db, boss, 'monthly')).find(
    (r) => r.id === paid.requestId,
  )!
  for (const r of june.records) await markRecordPaid(t.db, boss, r.id)
  await addTransaction(t.db, boss, { type: 'expense', amount: 70_000, reason: 'Water' })
  for (const [i, userId] of [stays, ...ids].entries()) {
    const name = userId === stays ? `${tag} Stays` : leavers[i - 1]!
    const fine = await assignPenalty(t.db, boss, {
      userId,
      amount: 50_000 + i,
      reason: `${name} came late`,
    })
    await markRecordPaid(t.db, boss, fine.recordId)
    const forgiven = await assignPenalty(t.db, boss, {
      userId,
      amount: 10_000 + i,
      reason: `${name} forgot the shirt`,
    })
    await waiveRecord(t.db, boss, forgiven.recordId)
    await assignPenalty(t.db, boss, {
      userId,
      amount: 30_000 + i,
      reason: `${name} still owes`,
    })
    await addTransaction(t.db, boss, {
      type: 'contribution',
      amount: 500_000 + i,
      category: 'Shirts',
      reason: `Cash from ${name}, 0901 234 567`,
      memberId: userId,
    })
    await reportMatchPayment(t.db, ctxOf(club, userId), match!.id, {
      amount: 100_000 + i,
      reference: `FT-${name}`,
    })
    const mine = (await listMatchPayments(t.db, boss, match!.id)).payments.find(
      (p) => p.userId === userId,
    )!
    await confirmMatchPayment(t.db, boss, mine.id)
  }
  return { club, admin, boss, stays, ids, match: match!.id }
}

describe('payments of a deleted person', () => {
  test('two of them in one team: same totals, no trace of either, everybody else as before', async () => {
    const names = ['Gone Alpha', 'Gone Beta']
    const { club, admin, boss, stays, ids, match } = await season('Kept', names)
    const before = await rowsOf(club)
    const sums = await totals(club, admin)
    expect(sums).toEqual({
      balance: 4 * 200_000 + 3 * (50_000 + 500_000 + 100_000) + 3 * 3 - 70_000,
      totalIn: 4 * 200_000 + 3 * (50_000 + 500_000 + 100_000) + 3 * 3,
      totalOut: 70_000,
    })

    for (const id of ids) {
      await remove(id)
      expect(await totals(club, admin)).toEqual(sums)
    }

    const after = await rowsOf(club)
    const text = JSON.stringify(after)
    for (const trace of [...ids, 'Gone', 'gone.']) expect(text).not.toContain(trace)
    // The note about the one who stayed is still theirs, and the only one with a phone number.
    expect(text.match(/0901 234 567/g)).toHaveLength(1)

    // The ledger lost no entry, amount, date or category.
    const money = (r: Row) => [r.id, r.type, r.amount, String(r.occurred_on), r.category]
    expect(after.fund_transactions!.map(money)).toEqual(before.fund_transactions!.map(money))
    // Only open debts are gone: one collection and one fine each.
    const settled = (rows: Row[]) => rows.filter((r) => r.status !== 'unpaid')
    const facts = (r: Row) => [
      r.id,
      r.request_id ?? r.match_id,
      r.amount,
      r.status,
      String(r.paid_at ?? r.confirmed_at),
      r.transaction_id,
    ]
    expect(settled(after.payment_records!).map(facts)).toEqual(
      settled(before.payment_records!).map(facts),
    )
    expect(before.payment_records!.length - after.payment_records!.length).toBe(4)
    expect(after.payment_records!.every((r) => r.status !== 'unpaid' || r.user_id !== null)).toBe(
      true,
    )
    expect(after.match_payments!.map(facts)).toEqual(before.match_payments!.map(facts))

    // Rows of the others are the same to the last column.
    const others = (rows: Record<string, Row[]>) =>
      TABLES.map((table) =>
        rows[table]!.filter((r) =>
          [stays, admin].includes(String(r.user_id ?? r.member_id ?? r.target_user_id)),
        ),
      )
    expect(others(after)).toEqual(others(before))
    expect(others(after).every((rows) => rows.length > 0)).toBe(true)
    expect(await myOpenDues(t.db, ctxOf(club, stays))).toHaveLength(2)

    // What the team sees.
    const monthly = await listPaymentRequests(t.db, boss, 'monthly')
    const people = (title: string) =>
      monthly.find((r) => r.title === title)!.records.map((r) => [r.userId, r.name, r.status])
    expect(people('Dues June')).toHaveLength(4)
    expect(people('Dues June').slice(2)).toEqual([
      [null, null, 'paid'],
      [null, null, 'paid'],
    ])
    expect(
      people('Dues July')
        .map((r) => r[0])
        .sort(),
    ).toEqual([admin, stays].sort())
    const fines = await listPaymentRequests(t.db, boss, 'penalty')
    expect(fines).toHaveLength(9)
    expect(fines.filter((f) => f.title === '')).toHaveLength(6)
    const { payments } = await listMatchPayments(t.db, boss, match)
    expect(payments.map((p) => [p.name, p.reference, p.status])).toEqual([
      ['Kept Stays', 'FT-Kept Stays', 'paid'],
      [null, null, 'paid'],
      [null, null, 'paid'],
    ])
    const ledger = (await listTransactions(t.db, boss)).filter(
      (x) => x.memberId === null && x.type === 'contribution',
    )
    // The name of a collection or a match belongs to the whole team and stays.
    const words = ledger.map((x) => `${x.category}: ${x.reason}`).sort()
    expect(words).toEqual(
      [
        'Shirts: null',
        'Shirts: null',
        'match_fee: Cup final',
        'match_fee: Cup final',
        'monthly: Dues June',
        'monthly: Dues June',
        'penalty: null',
        'penalty: null',
      ].sort(),
    )
    const { topContributors } = await fundSummary(t.db, boss)
    expect(topContributors.map((c) => c.userId).sort()).toEqual([admin, stays].sort())
  })

  test('a report that waits goes, a refused one stays without its note', async () => {
    const { club, boss, ids, match } = await season('Fee', ['Waits', 'Refused'])
    const [second] = await t.raw
      .insert(events)
      .values({ clubId: club, type: 'match', title: 'League', startsAt: new Date() })
      .returning({ id: events.id })
    for (const id of ids)
      await reportMatchPayment(t.db, ctxOf(club, id), second!.id, {
        amount: 90_000,
        reference: 'Ref secret',
      })
    const { payments } = await listMatchPayments(t.db, boss, second!.id)
    await rejectMatchPayment(
      t.db,
      boss,
      payments.find((p) => p.userId === ids[1])!.id,
      'Refused sent nothing',
    )
    for (const id of ids) await remove(id)
    const left = (await listMatchPayments(t.db, boss, second!.id)).payments
    expect(left).toMatchObject([
      { userId: null, name: null, status: 'rejected', reference: null, adminNote: null },
    ])
    expect((await listMatchPayments(t.db, boss, match)).payments).toHaveLength(3)
  })

  test('a club they have left, and one they are still in: told of both debts, taken out of both', async () => {
    const one = await season('Former', ['Moves On'])
    const me = one.ids[0]!
    const admin = await seedUser(t, 'Other Admin')
    const club = await seedClub(t, 'Other FC', admin)
    await seedMember(t, club, me)
    const fine = await assignPenalty(t.db, ctxOf(club, admin, 'admin'), {
      userId: me,
      amount: 5_000,
      reason: 'Moves On was rude',
    })
    await markRecordPaid(t.db, ctxOf(club, admin, 'admin'), fine.recordId)
    await assignPenalty(t.db, ctxOf(club, admin, 'admin'), {
      userId: me,
      amount: 7_000,
      reason: 'Moves On again',
    })
    await requestLeave(t.db, ctxOf(one.club, me))
    await approveLeave(t.db, one.boss, me)
    const sums = [await totals(one.club, one.admin), await totals(club, admin)]
    // July's dues and the last fine in the club they left, and the fine in the other.
    expect((await getAccountDeletionPreview(t.db, { userId: me })).owed).toBe(
      210_000 + 30_001 + 7_000,
    )
    await remove(me)
    expect([await totals(one.club, one.admin), await totals(club, admin)]).toEqual(sums)
    for (const c of [one.club, club]) {
      const text = JSON.stringify(await rowsOf(c))
      expect(text).not.toContain(me)
      expect(text).not.toContain('Moves On')
    }
  })

  test('the way operators delete a person leaves the same', async () => {
    const { club, admin, ids } = await season('Operator', ['Ops Gone'])
    const sums = await totals(club, admin)
    await deleteUserAccount(t.db, { kind: 'operator', id: 'op' }, ids[0]!)
    expect(await totals(club, admin)).toEqual(sums)
    const text = JSON.stringify(await rowsOf(club))
    expect(text).not.toContain(ids[0])
    expect(text).not.toContain('Ops Gone')
  })

  test('an admin who goes: what they recorded for others stays whole', async () => {
    const { club, admin, stays } = await season('Boss', ['Heir'])
    await t.raw.execute(
      sql`update club_members set role = 'admin' where club_id = ${club} and user_id = ${stays}`,
    )
    const sums = await totals(club, stays)
    await remove(admin)
    expect(await totals(club, stays)).toEqual(sums)
    const rows = await rowsOf(club)
    expect(JSON.stringify(rows)).not.toContain(admin)
    const notes = rows.fund_transactions!.filter((r) => r.member_id === stays && r.reason)
    expect(notes).toHaveLength(4)
  })

  test('the way to find them opens nothing for anybody who is signed in, or for another person', async () => {
    const { ids, stays } = await season('Wall', ['Behind Wall'])
    const seen = (forget: string, user: string) =>
      t.raw.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_app`)
        await tx.execute(
          sql`select set_config('app.forget_user', ${forget}, true), set_config('app.user_id', ${user}, true), set_config('app.club_id', '', true)`,
        )
        const people = new Set<unknown>()
        for (const [table, column] of [
          ['fund_transactions', 'member_id'],
          ['payment_requests', 'target_user_id'],
          ['payment_records', 'user_id'],
          ['match_payments', 'user_id'],
        ] as const)
          for (const r of (
            await tx.execute(
              sql`select ${sql.identifier(column)} as who from ${sql.identifier(table)}`,
            )
          ).rows as { who: unknown }[])
            people.add(r.who)
        // It reads; it cannot write without the club.
        const { rows } = await tx.execute(sql`update payment_records set amount = 1 returning id`)
        expect(rows).toEqual([])
        return [...people]
      })
    expect(await seen('', '')).toEqual([])
    expect(await seen(ids[0]!, stays)).toEqual([])
    expect(await seen(ids[0]!, ids[0]!)).toEqual([])
    expect(await seen(ids[0]!, '')).toEqual([ids[0]])
  })
})
