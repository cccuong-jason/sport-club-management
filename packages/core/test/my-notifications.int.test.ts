/**
 * A person's whole inbox and the reminder before a game on PGlite (ADR 0086): what the inbox
 * holds and for whom, row security, paging; and who is reminded of a game, when, and who is not.
 */
import { asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withClub, withUser } from '../src/db/client'
import { games } from '../src/db/games-schema'
import { notificationDeliveries } from '../src/db/notification-schema'
import { clubMembers, notifications } from '../src/db/schema'
import { cancelGame, createGame, joinGame, leaveGame, runGameSweep, updateGame } from '../src/games'
import {
  acknowledgeNotification,
  deliverDue,
  dispatchOutbox,
  fakeChannels,
  monotonicUuidv7 as uuidv7,
  registerDevice,
  updateNotificationPreferences,
} from '../src/notifications'
import {
  listNotificationsPage,
  markAllNotificationsRead,
  markNotificationRead,
} from '../src/repositories'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const rowsOf = (r: unknown) => (r as { rows: Record<string, unknown>[] }).rows

describe('the inbox of a person', () => {
  const GAME = '77777777-7777-4777-8777-777777777777'
  const base = Date.UTC(2027, 2, 1)
  let ann: string
  let ben: string
  let clubA: string
  let clubB: string
  let clubC: string
  const ids: Record<string, string> = {}

  async function note(
    name: string,
    clubId: string | null,
    recipientId: string,
    second: number,
    params: Record<string, string | number> = {},
  ) {
    ids[name] = uuidv7(base + second * 1000)
    await t.raw.insert(notifications).values({
      id: ids[name],
      clubId,
      recipientId,
      messageKey: clubId ? 'matchAccepted' : 'gameJoined',
      params,
      category: 'matches',
      createdAt: new Date(base + second * 1000),
    })
  }

  beforeAll(async () => {
    ann = await seedUser(t, 'Ann')
    ben = await seedUser(t, 'Ben')
    clubA = await seedClub(t, 'InboxA', ann)
    clubB = await seedClub(t, 'InboxB', ben)
    clubC = await seedClub(t, 'InboxC', ben)
    await seedMember(t, clubB, ann)
    await seedMember(t, clubC, ann)
    await note('a', clubA, ann, 1)
    await note('game', null, ann, 2, { gameId: GAME })
    await note('b', clubB, ann, 3)
    await note('formerClub', clubC, ann, 4)
    await note('benClub', clubB, ben, 5)
    await note('benGame', null, ben, 6, { gameId: GAME })
    await t.raw
      .update(clubMembers)
      .set({ status: 'inactive' })
      .where(sql`${clubMembers.clubId} = ${clubC} and ${clubMembers.userId} = ${ann}`)
  })

  test('holds every club they are in and their own, with what each row is about', async () => {
    const page = await listNotificationsPage(t.db, { userId: ann })
    expect(page.items.map((n) => [n.id, n.clubId, n.gameId])).toEqual([
      [ids.b, clubB, null],
      [ids.game, null, GAME],
      [ids.a, clubA, null],
    ])
    expect(page.unread).toBe(3)
    // A club's own list stays that club and the person's own.
    const inA = await listNotificationsPage(t.db, ctxOf(clubA, ann, 'admin'))
    expect(inA.items.map((n) => n.id)).toEqual([ids.game, ids.a])
  })

  test('a game id that is not an id is not passed on', async () => {
    const eve = await seedUser(t, 'Eve')
    await note('odd', null, eve, 1, { gameId: 'x' })
    expect((await listNotificationsPage(t.db, { userId: eve })).items[0]!.gameId).toBeNull()
  })

  test('nobody reads, marks or acknowledges somebody else’s, or those of a club they left', async () => {
    for (const id of [ids.benClub!, ids.benGame!, ids.formerClub!, uuidv7(), 'nope']) {
      await expect(markNotificationRead(t.db, { userId: ann }, id)).rejects.toMatchObject({
        code: 'not_found',
      })
      await expect(acknowledgeNotification(t.db, { userId: ann }, id)).rejects.toMatchObject({
        code: 'not_found',
      })
    }
  })

  test('row security holds the same line without the query’s help', async () => {
    const all = sql`select id from notifications order by created_at`
    const mine = rowsOf(await withUser(t.db, { userId: ann }, (tx) => tx.execute(all)))
    expect(mine.map((r) => r.id)).toEqual([ids.a, ids.game, ids.b])
    const touched = await withUser(t.db, { userId: ann }, (tx) =>
      tx.execute(
        sql`update notifications set read_at = now() where recipient_id = ${ben} returning id`,
      ),
    )
    expect(rowsOf(touched)).toEqual([])
    // Handing a row of one's own to somebody else is refused.
    await expect(
      withUser(t.db, { userId: ann }, (tx) =>
        tx.execute(sql`update notifications set recipient_id = ${ben} where id = ${ids.b}`),
      ),
    ).rejects.toThrow()
    // With a club selected, the person's rows of another club stay out of sight.
    const inA = await withClub(t.db, ctxOf(clubA, ann, 'admin'), (tx) => tx.execute(all))
    expect(rowsOf(inA).map((r) => r.id)).not.toContain(ids.b)
  })

  test('read one, a receipt, read all: across clubs, and only one’s own', async () => {
    expect(await markNotificationRead(t.db, { userId: ann }, ids.b!)).toEqual({
      clubId: clubB,
      gameId: null,
    })
    await acknowledgeNotification(t.db, { userId: ann }, ids.a!)
    await acknowledgeNotification(t.db, { userId: ann }, ids.game!)
    const unread = await listNotificationsPage(t.db, { userId: ann }, { unreadOnly: true })
    expect(unread.items.map((n) => n.id)).toEqual([ids.game, ids.a])
    expect(await markAllNotificationsRead(t.db, { userId: ann })).toBe(2)
    expect(await markNotificationRead(t.db, { userId: ann }, ids.game!)).toEqual({
      clubId: null,
      gameId: GAME,
    })
    expect(await markAllNotificationsRead(t.db, { userId: ann })).toBe(0)
    expect((await listNotificationsPage(t.db, { userId: ben })).unread).toBe(2)
  })

  test('pages do not skip rows written in the same millisecond', async () => {
    const pat = await seedUser(t, 'Pat')
    const made = [uuidv7(base), uuidv7(base), uuidv7(base)]
    for (const [i, id] of made.entries()) {
      await t.raw.execute(sql`insert into notifications (id, recipient_id, message_key, created_at)
        values (${id}, ${pat}, 'gameJoined', ${`2027-03-01T00:00:00.12345${i < 2 ? 6 : 7}Z`}::timestamptz)`)
    }
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const page = await listNotificationsPage(t.db, { userId: pat }, { limit: 1, cursor })
      seen.push(...page.items.map((n) => n.id))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toEqual([...made].reverse())
  })
})

describe('the reminder before a game', () => {
  const local = (s: string) => new Date(`2027-06-${s}:00+07:00`)
  const MADE = local('01T10:00')
  let host: string
  let p: string[]

  const make = (starts: Date, now = MADE, over: Record<string, unknown> = {}) =>
    createGame(
      t.db,
      { userId: host },
      {
        sport: 'badminton',
        format: 'open_session',
        venueName: 'Hall 3',
        startsAt: starts.toISOString(),
        endsAt: new Date(starts.getTime() + 2 * 3_600_000).toISOString(),
        capacity: 4,
        pricePerPerson: 0,
        ...over,
      },
      now,
    )
  const join = (i: number, gameId: string, now = MADE) =>
    joinGame(t.db, { userId: p[i]! }, gameId, {}, now)
  const run = async (now: Date) => {
    await runGameSweep(t.db, { now })
    await dispatchOutbox(t.db, { now, limit: 1000 })
  }
  const reminded = async (gameId: string) =>
    (
      await t.raw
        .select()
        .from(notifications)
        .where(
          sql`${notifications.messageKey} = 'gameStartingSoon' and ${notifications.params} ->> 'gameId' = ${gameId}`,
        )
        .orderBy(asc(notifications.createdAt), asc(notifications.id))
    ).map((n) => ({ who: n.recipientId, n }))
  const who = async (gameId: string) => (await reminded(gameId)).map((r) => r.who).sort()
  const people = (...xs: string[]) => [...xs].sort()

  beforeAll(async () => {
    host = await seedUser(t, 'Host')
    p = []
    for (let i = 0; i < 6; i++) p.push(await seedUser(t, `P${i}`))
  })

  test('2 hours before: the host, who does not play, and every confirmed player, once', async () => {
    const g = await make(local('05T20:00'), MADE, { organiserPlays: false, capacity: 2 })
    await join(0, g.id)
    await join(1, g.id)
    await join(2, g.id) // on the waitlist
    await run(local('05T17:59'))
    expect(await who(g.id)).toEqual([])
    await run(local('05T18:00'))
    await run(local('05T18:01'))
    expect(await who(g.id)).toEqual(people(host, p[0]!, p[1]!))
    const { n } = (await reminded(g.id))[0]!
    expect(n).toMatchObject({ category: 'reminders', clubId: null })
    expect(n.params).toMatchObject({ venue: 'Hall 3', startsAt: local('05T20:00').toISOString() })
  })

  test('a host who plays gets one, not two', async () => {
    const g = await make(local('05T20:00'), MADE, { organiserPlays: true })
    await run(local('05T18:00'))
    expect(await who(g.id)).toEqual([host])
  })

  test('06:00: at 20:00 the evening before, and nothing in the night', async () => {
    const g = await make(local('06T06:00'))
    await join(0, g.id)
    await run(local('05T19:59'))
    expect(await who(g.id)).toEqual([])
    await run(local('05T20:00'))
    await run(local('06T04:00'))
    expect(await who(g.id)).toEqual(people(host, p[0]!))
  })

  test('made or joined later than that: none', async () => {
    const late = await make(local('05T20:00'), local('05T18:30'))
    await join(0, late.id, local('05T18:31'))
    const early = await make(local('06T06:00'), local('05T21:00'))
    await run(local('05T18:40'))
    await run(local('05T21:01'))
    expect(await who(late.id)).toEqual([])
    expect(await who(early.id)).toEqual([])

    // The sweep was down at 18:00; who joined meanwhile did so after the reminder's time.
    const g = await make(local('07T20:00'))
    await join(0, g.id)
    await join(1, g.id, local('07T18:10'))
    await run(local('07T18:20'))
    expect(await who(g.id)).toEqual(people(host, p[0]!))
  })

  const moveTo = (gameId: string, s: string, now: Date) =>
    updateGame(
      t.db,
      { userId: host },
      gameId,
      {
        startsAt: local(s).toISOString(),
        endsAt: new Date(local(s).getTime() + 3_600_000).toISOString(),
      },
      now,
    )
  /** Who was reminded of the game at this start. */
  const whoAt = async (gameId: string, s: string) =>
    (await reminded(gameId))
      .filter((r) => r.n.params?.startsAt === local(s).toISOString())
      .map((r) => r.who)
      .sort()

  test('a changed time moves it', async () => {
    const g = await make(local('08T20:00'))
    await join(0, g.id)
    await moveTo(g.id, '09T20:00', local('08T12:00'))
    await run(local('08T18:00'))
    expect(await who(g.id)).toEqual([])
    await run(local('09T18:00'))
    expect(await who(g.id)).toEqual(people(host, p[0]!))
  })

  test('moved after it went out: a new one for the new start, once, to who is still in', async () => {
    const g = await make(local('16T20:00'))
    await join(0, g.id)
    await join(1, g.id)
    await run(local('16T18:00'))
    expect(await whoAt(g.id, '16T20:00')).toEqual(people(host, p[0]!, p[1]!))
    await join(2, g.id, local('16T18:05'))
    await moveTo(g.id, '17T20:00', local('16T18:10'))
    await leaveGame(t.db, { userId: p[1]! }, g.id, local('16T18:20'))
    await run(local('17T17:59'))
    expect(await whoAt(g.id, '17T20:00')).toEqual([])
    await run(local('17T18:00'))
    await run(local('17T18:01'))
    expect(await whoAt(g.id, '17T20:00')).toEqual(people(host, p[0]!, p[2]!))
    expect(await whoAt(g.id, '16T20:00')).toHaveLength(3)
  })

  test('moved when the new moment has passed: no second one', async () => {
    const g = await make(local('18T20:00'))
    await join(0, g.id)
    await run(local('18T18:00'))
    await moveTo(g.id, '18T20:30', local('18T18:40'))
    await run(local('18T18:41'))
    await run(local('18T20:00'))
    expect(await who(g.id)).toEqual(people(host, p[0]!))
    expect(await whoAt(g.id, '18T20:30')).toEqual([])
  })

  test('moved away and back to a start they were told about: once for that start', async () => {
    const g = await make(local('20T21:00'))
    await join(0, g.id)
    await run(local('20T19:00'))
    await moveTo(g.id, '21T21:00', local('20T19:10'))
    await moveTo(g.id, '20T21:00', local('20T19:20'))
    // Its moment has passed; even if the sweep looked at it again, nobody is told twice.
    await t.raw
      .update(games)
      .set({ reminderAt: local('20T19:30') })
      .where(eq(games.id, g.id))
    await run(local('20T19:30'))
    expect(await whoAt(g.id, '20T21:00')).toEqual(people(host, p[0]!))
    expect(await who(g.id)).toHaveLength(2)
  })

  test('a time moved between the sweep and the dispatch does not use up the reminder', async () => {
    const g = await make(local('11T20:00'))
    await runGameSweep(t.db, { now: local('11T18:00') })
    await updateGame(
      t.db,
      { userId: host },
      g.id,
      { startsAt: local('12T20:00').toISOString(), endsAt: local('12T21:00').toISOString() },
      local('11T18:00'),
    )
    await dispatchOutbox(t.db, { now: local('11T18:01'), limit: 1000 })
    expect(await who(g.id)).toEqual([])
    await run(local('12T18:00'))
    expect(await who(g.id)).toEqual([host])
  })

  test('a cancelled game and a player who left: none', async () => {
    const off = await make(local('13T20:00'))
    await join(0, off.id)
    await cancelGame(t.db, { userId: host }, off.id, {}, local('13T12:00'))
    const g = await make(local('13T20:00'))
    await join(1, g.id)
    await join(2, g.id)
    await leaveGame(t.db, { userId: p[1]! }, g.id, local('13T12:00'))
    await run(local('13T18:00'))
    expect(await who(off.id)).toEqual([])
    expect(await who(g.id)).toEqual(people(host, p[2]!))
  })

  test('the push: held by own quiet hours, dropped for who leaves meanwhile, ends at the start', async () => {
    const [stays, leaves] = [p[3]!, p[4]!]
    for (const userId of [stays, leaves]) {
      await registerDevice(
        t.db,
        { userId },
        { platform: 'android', token: `${userId}:${'t'.repeat(40)}`, locale: 'vi' },
        MADE,
      )
      await updateNotificationPreferences(
        t.db,
        { userId },
        { quietHours: { start: '17:00', end: '19:00' } },
      )
    }
    const g = await make(local('15T20:00'))
    await join(3, g.id)
    await join(4, g.id)
    await run(local('15T18:00'))
    const channels = fakeChannels()
    await deliverDue(t.db, { channels, now: () => local('15T18:01'), limit: 500 })
    await leaveGame(t.db, { userId: leaves }, g.id, local('15T18:30'))
    await deliverDue(t.db, { channels, now: () => local('15T19:00'), limit: 500 })
    const state = async (userId: string) => {
      const [d] = await t.raw
        .select()
        .from(notificationDeliveries)
        .where(
          sql`${notificationDeliveries.recipientId} = ${userId} and ${notificationDeliveries.category} = 'reminders'`,
        )
      return d
    }
    expect(await state(stays)).toMatchObject({
      channel: 'mobile_push',
      status: 'sent',
      sentAt: local('15T19:00'),
      expiresAt: local('15T20:00'),
    })
    expect(await state(leaves)).toMatchObject({
      status: 'cancelled',
      lastErrorCode: 'recipient_absent',
    })
  })

  test('the migration’s backfill agrees with the code for every half hour of a day', async () => {
    const { readFileSync } = await import('node:fs')
    const file = new URL('../drizzle/0083_my_notifications_rls.sql', import.meta.url)
    const backfill = readFileSync(file, 'utf8').split('--> statement-breakpoint').at(-1)!
    const day = new Date(Math.ceil(Date.now() / 86_400_000) * 86_400_000 + 3 * 86_400_000)
    const made: { id: string; at: Date | null }[] = []
    for (let i = 0; i < 48; i++) {
      const g = await make(new Date(day.getTime() + i * 1_800_000), new Date())
      const [row] = await t.raw.select().from(games).where(eq(games.id, g.id))
      made.push({ id: g.id, at: row!.reminderAt })
    }
    await t.raw.execute(sql`update games set reminder_at = null`)
    await t.raw.execute(sql.raw(backfill))
    for (const m of made) {
      const [row] = await t.raw.select().from(games).where(eq(games.id, m.id))
      expect(row!.reminderAt).toEqual(m.at)
      expect(m.at).not.toBeNull()
    }
  })
})
