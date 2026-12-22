/**
 * Attendance on a confirmed club match and the organiser's note (ADR 0056) on a real Postgres:
 * who may answer for whom and until when, counts for both sides, the append-only log, and what
 * the RLS roles can and cannot see.
 */
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { withClub } from '../src/db/client'
import { clubMembers } from '../src/db/schema'
import { matchAttendanceLog } from '../src/db/schema-matches'
import * as m from '../src/matches/repository'
import { asMatchCounts } from '../src/matches/repository/tx'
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
const T0 = new Date('2027-03-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)
const KICKOFF = 120

type Club = { id: string; admin: string; players: string[]; applicant: string }
let host: Club
let guest: Club
let third: Club
let matchId: string

async function club(name: string, players: number): Promise<Club> {
  const admin = await seedUser(t, `${name}Admin`)
  const id = await seedClub(t, `${name} FC`, admin)
  const ids: string[] = []
  for (let i = 1; i <= players; i++) {
    const u = await seedUser(t, `${name}Player${i}`)
    await seedMember(t, id, u)
    ids.push(u)
  }
  const applicant = await seedUser(t, `${name}Applicant`)
  await seedMember(t, id, applicant, 'pending_approval')
  return { id, admin, players: ids, applicant }
}
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')
const player = (c: Club, i = 0) => ctxOf(c.id, c.players[i]!, 'member')

async function newMatch() {
  const draft = await m.createMatchPost(
    t.db,
    admin(host),
    {
      venueName: 'Pitch 7',
      startsAt: at(KICKOFF).toISOString(),
      endsAt: at(KICKOFF + 1.5).toISOString(),
      pitchType: 'seven_a_side',
      levelMin: 2,
      levelMax: 3,
      feeSplit: 'split_even',
      depositAmount: 0,
      note: 'Public words',
    },
    at(0),
  )
  await m.openMatchPost(t.db, admin(host), draft.id, at(0))
  await m.acceptMatchPost(t.db, admin(guest), draft.shareToken, at(1))
  return draft
}
const setStatus = (userId: string, clubId: string, status: 'active' | 'inactive') =>
  t.raw
    .update(clubMembers)
    .set({ status })
    .where(and(eq(clubMembers.clubId, clubId), eq(clubMembers.userId, userId)))

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Host', 2)
  guest = await club('Guest', 1)
  third = await club('Third', 0)
})
afterAll(async () => {
  await t?.close()
})
beforeEach(async () => {
  matchId = (await newMatch()).id
})

describe('answers', () => {
  test('everyone starts pending; both teams read the same counts', async () => {
    const mine = await m.getClubMatch(t.db, player(host), matchId, at(2))
    expect(mine.attendance).toEqual({
      open: true,
      closesAt: at(KICKOFF),
      host: { going: 0, absent: 0, pending: 3, rosterSize: 3 },
      guest: { going: 0, absent: 0, pending: 2, rosterSize: 2 },
      viewer: { state: 'pending', answeredAt: null, answeredBySelf: null },
    })
    expect(mine.viewerTodo).toEqual({ needsAttendance: true })

    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'going' }, at(3))
    await m.setMyMatchAttendance(t.db, player(host, 1), matchId, { state: 'absent' }, at(3))
    const theirs = await m.getClubMatch(t.db, admin(guest), matchId, at(4))
    expect(theirs.attendance!.host).toEqual({ going: 1, absent: 1, pending: 1, rosterSize: 3 })
    expect(theirs.attendance!.viewer.state).toBe('pending')
    // Counts only: no id or name of the other team's people.
    for (const id of [...host.players, 'HostPlayer'])
      expect(JSON.stringify(theirs)).not.toContain(id)
  })

  test('the player answers, changes it, withdraws it; the list read agrees', async () => {
    const going = await m.setMyMatchAttendance(
      t.db,
      player(host),
      matchId,
      { state: 'going' },
      at(3),
    )
    expect(going.attendance!.viewer).toEqual({
      state: 'going',
      answeredAt: at(3),
      answeredBySelf: true,
    })
    expect(going.viewerTodo.needsAttendance).toBe(false)
    const list = await m.listClubMatches(t.db, player(host), 'active', at(4))
    expect(list.find((x) => x.id === matchId)).toMatchObject({
      attendance: { host: { going: 1 }, viewer: { state: 'going' } },
      viewerTodo: { needsAttendance: false },
    })
    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'absent' }, at(5))
    const back = await m.setMyMatchAttendance(
      t.db,
      player(host),
      matchId,
      { state: 'pending' },
      at(6),
    )
    expect(back.attendance!.host).toEqual({ going: 0, absent: 0, pending: 3, rosterSize: 3 })
    expect(back.viewerTodo.needsAttendance).toBe(true)
  })

  test('a captain answers for a member; a member cannot', async () => {
    const [p] = host.players
    const sheet = await m.setMemberMatchAttendance(
      t.db,
      admin(host),
      matchId,
      p!,
      { state: 'going' },
      at(3),
    )
    expect(sheet).toMatchObject({ side: 'host', open: true, counts: { going: 1, pending: 2 } })
    expect(sheet.members.map((x) => [x.displayName, x.state, x.answeredBySelf])).toEqual([
      ['HostAdmin', 'pending', null],
      ['HostPlayer1', 'going', false],
      ['HostPlayer2', 'pending', null],
    ])
    await expect(
      m.setMemberMatchAttendance(t.db, player(host, 1), matchId, p!, { state: 'absent' }, at(3)),
    ).rejects.toMatchObject({ code: 'forbidden' })
    // Not on the roster: another club's player, or someone still waiting for approval.
    for (const u of [guest.players[0]!, host.applicant]) {
      await expect(
        m.setMemberMatchAttendance(t.db, admin(host), matchId, u, { state: 'going' }, at(3)),
      ).rejects.toMatchObject({ code: 'not_found' })
    }
  })

  test('answers close at kick-off, for captains too; counts stay readable', async () => {
    await m.setMyMatchAttendance(
      t.db,
      player(host),
      matchId,
      { state: 'going' },
      new Date(at(KICKOFF).getTime() - 1),
    )
    for (const run of [
      () => m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'absent' }, at(KICKOFF)),
      () =>
        m.setMemberMatchAttendance(
          t.db,
          admin(host),
          matchId,
          host.players[1]!,
          { state: 'going' },
          at(KICKOFF),
        ),
    ]) {
      await expect(run()).rejects.toMatchObject({ problemCode: 'match_already_started' })
    }
    const v = await m.getClubMatch(t.db, player(host, 1), matchId, at(KICKOFF))
    expect(v.attendance).toMatchObject({ open: false, host: { going: 1 } })
    expect(v.viewerTodo.needsAttendance).toBe(false)
  })

  test('a cancelled match carries no attendance and takes no answer', async () => {
    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'going' }, at(3))
    const v = await m.cancelMatch(t.db, admin(host), matchId, at(4))
    expect(v.attendance).toBeNull()
    expect(v.viewerTodo.needsAttendance).toBe(false)
    await expect(
      m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'absent' }, at(5)),
    ).rejects.toMatchObject({ problemCode: 'match_finished' })
    await expect(m.getMatchAttendance(t.db, admin(host), matchId, at(5))).rejects.toMatchObject({
      problemCode: 'match_finished',
    })
  })

  test('the roster is live: who leaves drops out of the counts, answer included', async () => {
    const [p] = guest.players
    await m.setMyMatchAttendance(t.db, player(guest), matchId, { state: 'going' }, at(3))
    await setStatus(p!, guest.id, 'inactive')
    try {
      const v = await m.getClubMatch(t.db, admin(host), matchId, at(4))
      expect(v.attendance!.guest).toEqual({ going: 0, absent: 0, pending: 1, rosterSize: 1 })
    } finally {
      await setStatus(p!, guest.id, 'active')
    }
  })

  test('someone in both clubs can go with one side only, until they leave it', async () => {
    const both = guest.players[0]!
    await seedMember(t, host.id, both)
    try {
      await m.setMyMatchAttendance(t.db, player(guest), matchId, { state: 'going' }, at(3))
      const asHost = ctxOf(host.id, both, 'member')
      await expect(
        m.setMyMatchAttendance(t.db, asHost, matchId, { state: 'going' }, at(4)),
      ).rejects.toMatchObject({ problemCode: 'attendance_on_other_side', code: 'conflict' })
      await m.setMyMatchAttendance(t.db, asHost, matchId, { state: 'absent' }, at(4))
      await setStatus(both, guest.id, 'inactive')
      const v = await m.setMyMatchAttendance(t.db, asHost, matchId, { state: 'going' }, at(5))
      expect(v.attendance!.host.going).toBe(1)
    } finally {
      await setStatus(both, guest.id, 'active')
      await t.raw
        .delete(clubMembers)
        .where(and(eq(clubMembers.clubId, host.id), eq(clubMembers.userId, both)))
    }
  })

  test('every change is logged with who made it; a repeat is not a change', async () => {
    const [p] = host.players
    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'going' }, at(3))
    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'going' }, at(4))
    await m.setMemberMatchAttendance(t.db, admin(host), matchId, p!, { state: 'absent' }, at(5))
    const log = await t.raw
      .select()
      .from(matchAttendanceLog)
      .where(eq(matchAttendanceLog.matchId, matchId))
      .orderBy(asc(matchAttendanceLog.at))
    expect(log.map((l) => [l.userId, l.fromState, l.toState, l.actorUserId, l.at])).toEqual([
      [p, 'pending', 'going', p, at(3)],
      [p, 'going', 'absent', host.admin, at(5)],
    ])
  })
})

describe('organiser note', () => {
  test('the host captain writes it; both teams read it; the share link does not', async () => {
    const { id, shareToken } = await newMatch()
    const v = await m.setOrganiserNote(
      t.db,
      admin(host),
      id,
      { text: '  White shirts, pay at the pitch ' },
      at(3),
    )
    expect(v.organiserNote).toEqual({ text: 'White shirts, pay at the pitch', updatedAt: at(3) })
    const theirs = await m.getClubMatch(t.db, player(guest), id, at(4))
    expect(theirs.organiserNote?.text).toBe('White shirts, pay at the pitch')
    expect(theirs.note).toBe('Public words')
    await expect(m.getMatchPostByShareToken(t.db, shareToken, at(4))).rejects.toMatchObject({
      code: 'not_found',
    })
    const cleared = await m.setOrganiserNote(t.db, admin(host), id, { text: ' ' }, at(5))
    expect(cleared.organiserNote).toBeNull()
  })

  test('not the guest, not a member, not after kick-off, not too long', async () => {
    const note = { text: 'White shirts' }
    await expect(
      m.setOrganiserNote(t.db, admin(guest), matchId, note, at(3)),
    ).rejects.toMatchObject({ problemCode: 'not_host' })
    await expect(
      m.setOrganiserNote(t.db, player(host), matchId, note, at(3)),
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      m.setOrganiserNote(t.db, admin(host), matchId, note, at(KICKOFF)),
    ).rejects.toMatchObject({ problemCode: 'match_already_started' })
    await expect(
      m.setOrganiserNote(t.db, admin(host), matchId, { text: 'x'.repeat(281) }, at(3)),
    ).rejects.toThrow()
  })
})

describe('row level security', () => {
  const count = async (c: Club, q: string, counts = false) =>
    withClub(t.db, admin(c), async (tx) => {
      const run = () => tx.execute(sql.raw(q))
      return firstRow<{ n: number }>(counts ? await asMatchCounts(tx, run) : await run()).n
    })
  const refused = (e: unknown) =>
    /row-level security|permission denied/.test(
      String((e as { cause?: Error }).cause?.message ?? (e as Error).message),
    )

  test('scm_app sees its own side only; the log cannot be rewritten', async () => {
    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'going' }, at(3))
    for (const table of ['match_attendance', 'match_attendance_log']) {
      const q = `select count(*)::int as n from ${table} where match_id = '${matchId}'`
      expect(await count(host, q), table).toBe(1)
      expect(await count(guest, q), table).toBe(0)
      expect(await count(third, q), table).toBe(0)
      await expect(count(host, `delete from ${table}`), table).rejects.toSatisfy(refused)
    }
    await expect(
      count(host, `update match_attendance_log set to_state = 'absent'`),
    ).rejects.toSatisfy(refused)
  })

  test('only the host club writes the note, even in SQL', async () => {
    const insert = (c: Club) =>
      withClub(t.db, admin(c), (tx) =>
        tx.execute(
          sql.raw(
            `insert into match_organiser_notes (match_id, host_club_id, guest_club_id, text, updated_at)
             values ('${matchId}', '${host.id}', '${guest.id}', 'x', now())`,
          ),
        ),
      )
    await expect(insert(guest)).rejects.toSatisfy(refused)
    await insert(host)
  })

  test('scm_match_counts stays inside the acting club’s matches and sees no contact data', async () => {
    await m.setMyMatchAttendance(t.db, player(host), matchId, { state: 'going' }, at(3))
    const answers = `select count(*)::int as n from match_attendance where match_id = '${matchId}'`
    expect(await count(guest, answers, true)).toBe(1)
    expect(await count(third, answers, true)).toBe(0)
    const members = `select count(*)::int as n from club_members where club_id = '${host.id}'`
    expect(await count(guest, members, true)).toBeGreaterThan(0)
    expect(await count(third, members, true)).toBe(0)
    for (const q of [
      'select count(*)::int as n from users',
      `select count(answered_at)::int as n from match_attendance`,
      `update match_attendance set state = 'absent'`,
    ]) {
      await expect(count(guest, q, true)).rejects.toSatisfy(refused)
    }
  })
})
