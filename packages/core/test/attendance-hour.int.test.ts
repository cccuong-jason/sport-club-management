/** An event counts from its hour in Vietnam, not from the morning of its day. */
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { events } from '../src/db/schema'
import type { ClubContext } from '../src/domain/context'
import {
  attendanceReport,
  createEvent,
  markAttendance,
  recentEventAttendance,
} from '../src/repositories'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
let ctx: ClubContext
let other: ClubContext

async function club(name: string): Promise<ClubContext> {
  const admin = await seedUser(t, `${name} Admin`)
  return ctxOf(await seedClub(t, name, admin), admin, 'admin')
}
beforeAll(async () => {
  t = await createTestDb()
  ctx = await club('Hours')
  other = await club('Others')
})
afterAll(() => t.close())
beforeEach(async () => {
  await t.raw.delete(events)
})

const add = (title: string, date: string, startTime: string, of = ctx) =>
  createEvent(t.db, of, {
    title,
    type: 'match',
    date,
    startTime,
    endTime: '23:00',
    location: 'Pitch A',
  })
/** As older rows may be: no hour, or one nobody can read. */
const setHour = (id: string, startTime: string | null) =>
  t.raw.update(events).set({ startTime }).where(eq(events.id, id))

const vn = (at: string) => new Date(`${at}:00+07:00`)
const counted = async (at: string) => {
  const now = vn(at)
  const bars = (await recentEventAttendance(t.db, ctx, { now })).map((e) => e.title)
  // The report and the bars must never disagree about what has started.
  expect((await attendanceReport(t.db, ctx, { to: now })).events).toBe(bars.length)
  return bars
}

describe('an event counts once it has started', () => {
  test('not on the morning of its day, and from its hour on', async () => {
    await add('Evening', '2027-02-06', '19:30')
    expect(await counted('2027-02-06T07:00')).toEqual([])
    expect(await counted('2027-02-06T19:29')).toEqual([])
    expect(await counted('2027-02-06T19:30')).toEqual(['Evening'])
  })

  test('before 07:00 too, when its stored day has not begun yet', async () => {
    await add('Early', '2027-02-06', '05:30')
    expect(await counted('2027-02-06T05:29')).toEqual([])
    expect(await counted('2027-02-06T05:30')).toEqual(['Early'])
  })

  test('on its own side of midnight', async () => {
    await add('Late', '2027-02-06', '23:30')
    await add('After midnight', '2027-02-07', '00:15')
    expect(await counted('2027-02-06T23:29')).toEqual([])
    expect(await counted('2027-02-07T00:00')).toEqual(['Late'])
    expect(await counted('2027-02-07T00:15')).toEqual(['Late', 'After midnight'])
  })

  test.each([null, '', '7pm', '25:00'])(
    'without an hour (%j) once its day is over',
    async (hour) => {
      await setHour((await add('No hour', '2027-02-06', '19:00')).id, hour)
      expect(await counted('2027-02-06T23:58')).toEqual([])
      expect(await counted('2027-02-06T23:59')).toEqual(['No hour'])
    },
  )
})

test('the marks of an event come with it, also at the start of a range', async () => {
  const early = await add('Morning', '2027-02-06', '08:00')
  const late = await add('Evening', '2027-02-06', '19:00')
  await markAttendance(t.db, ctx, early.id, ctx.userId, 'present')
  await markAttendance(t.db, ctx, late.id, ctx.userId, 'absent')
  const report = async (range: { from?: Date; to?: Date }) => {
    const r = await attendanceReport(t.db, ctx, range)
    return [r.events, r.rows[0]!.present, r.rows[0]!.absent]
  }
  expect(await report({ to: vn('2027-02-06T12:00') })).toEqual([1, 1, 0])
  expect(await report({ from: vn('2027-02-06T12:00') })).toEqual([1, 0, 1])
  expect(await report({ from: vn('2027-02-06T00:00'), to: vn('2027-02-07T00:00') })).toEqual([
    2, 1, 1,
  ])
  expect(await report({})).toEqual([2, 1, 1])
})

test('two events of one day stand in the order of their hours, and the latest are kept', async () => {
  await add('Evening', '2027-02-06', '19:00')
  await add('Morning', '2027-02-06', '08:00')
  await add('Noon', '2027-02-06', '12:00')
  const now = vn('2027-02-07T00:00')
  const titles = async (limit: number) =>
    (await recentEventAttendance(t.db, ctx, { now, limit })).map((e) => e.title)
  expect(await titles(5)).toEqual(['Morning', 'Noon', 'Evening'])
  expect(await titles(2)).toEqual(['Noon', 'Evening'])
})

test('an event that was held counts without marks, and never one of another club', async () => {
  await add('Held', '2027-02-06', '19:00')
  await add('Theirs', '2027-02-06', '19:00', other)
  const now = vn('2027-02-07T00:00')
  expect(await recentEventAttendance(t.db, ctx, { now })).toMatchObject([
    { title: 'Held', present: 0, marked: 0 },
  ])
  expect((await attendanceReport(t.db, ctx, { to: now })).events).toBe(1)
})
