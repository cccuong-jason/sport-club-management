/**
 * Deleting an account and keeping its address in step with the identity provider (ADR 0069): what goes, what
 * stays for others, what stands in the way, and that nobody else's data is touched.
 */
import { PLAYER_CARD_TERMS_VERSION } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  AccountDeletedError,
  AccountDeletionBlockedError,
  deleteOwnAccount,
  finishAccountDeletion,
  getAccountDeletion,
  getAccountDeletionPreview,
  getEmailHolder,
  isEmailTaken,
  markPhotoDeleted,
  syncUserEmail,
} from '../src/account'
import { gamePlaces, games } from '../src/db/games-schema'
import { accountDeletions, clubMembers, clubs, paymentRecords, users } from '../src/db/schema'
import { matchPosts } from '../src/db/schema-matches'
import { IdentityConflictError } from '../src/domain/identity'
import {
  cancelGame,
  createGame,
  getGame,
  joinGame,
  runGameSweep,
  setOrganiserPaymentAccount,
} from '../src/games/repository'
import { createMatchPost, openMatchPost } from '../src/matches/repository'
import { upsertPlayerProfile } from '../src/player-card/repository'
import { assignPenalty } from '../src/repositories/funds'
import { setMemberRole } from '../src/repositories/members'
import { getUserIdByClerkId, upsertUserFromIdentity } from '../src/repositories/users'
import { createTestDb, ctxOf, seedClub, seedMember, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-06-01T01:00:00Z')
const at = (h: number) => new Date(T0.getTime() + h * H)
const as = (userId: string) => ({ userId })
const game = (over: Record<string, unknown> = {}) => ({
  sport: 'badminton',
  format: 'open_session' as const,
  venueName: 'Hall 3',
  venueLocation: { lat: 10.78, lng: 106.7 },
  startsAt: at(48).toISOString(),
  endsAt: at(50).toISOString(),
  capacity: 2,
  pricePerPerson: 0,
  ...over,
})
const preview = (id: string, now = T0) => getAccountDeletionPreview(t.db, as(id), now)
const remove = (id: string, now = T0) => deleteOwnAccount(t.db, as(id), now)
const blocked = (id: string, now = T0) =>
  expect(remove(id, now)).rejects.toBeInstanceOf(AccountDeletionBlockedError)
const row = async (id: string) =>
  (await t.raw.select().from(users).where(eq(users.id, id)))[0] ?? null

beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

test('no table can hold an account back: every reference to users goes with it or lets go', async () => {
  const { rows } = await t.raw.execute(sql`
    select conrelid::regclass::text as tbl, conname from pg_constraint
    where contype = 'f' and confrelid = 'users'::regclass and confdeltype not in ('c', 'n')`)
  expect(rows).toEqual([])
})

describe('what stands in the way', () => {
  test('the only admin of a club with members, until somebody else is admin', async () => {
    const [admin, member] = [await seedUser(t, 'Only Admin'), await seedUser(t, 'Its Member')]
    const club = await seedClub(t, 'Kept FC', admin)
    await seedMember(t, club, member)
    expect((await preview(admin)).blockers).toEqual([
      { kind: 'only_admin', clubId: club, clubName: 'Kept FC' },
    ])
    await blocked(admin)
    expect(await row(admin)).not.toBeNull()
    await setMemberRole(t.db, ctxOf(club, admin, 'admin'), member, 'admin')
    expect((await preview(admin)).blockers).toEqual([])
    await remove(admin)
    const left = await t.raw.select().from(clubMembers).where(eq(clubMembers.clubId, club))
    expect(left.map((m) => [m.userId, m.role])).toEqual([[member, 'admin']])
    const [c] = await t.raw.select().from(clubs).where(eq(clubs.id, club))
    expect(c).toMatchObject({ createdBy: null, isPublic: true })
  })

  test('two last admins at the same moment: one of them stays', async () => {
    const [a, b, m] = [
      await seedUser(t, 'Admin One'),
      await seedUser(t, 'Admin Two'),
      await seedUser(t, 'Member Three'),
    ]
    const club = await seedClub(t, 'Race FC', a)
    await seedMember(t, club, b)
    await seedMember(t, club, m)
    await setMemberRole(t.db, ctxOf(club, a, 'admin'), b, 'admin')
    const done = await Promise.allSettled([remove(a), remove(b)])
    expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected'])
    const admins = (
      await t.raw.select().from(clubMembers).where(eq(clubMembers.clubId, club))
    ).filter((x) => x.role === 'admin')
    expect(admins).toHaveLength(1)
  })

  test('a hosted game that is not over, until it is cancelled', async () => {
    const host = await seedUser(t, 'Host Open')
    const g = await createGame(t.db, as(host), game(), T0)
    expect((await preview(host)).blockers).toMatchObject([{ kind: 'hosted_game', gameId: g.id }])
    await blocked(host)
    await cancelGame(t.db, as(host), g.id, {}, T0)
    expect(await preview(host)).toMatchObject({ blockers: [], pastHostedGames: 1 })
    await remove(host)
    expect(await row(host)).toBeNull()
  })

  test('a club of one with a match open to others; without one it is closed', async () => {
    const [solo, asker] = [await seedUser(t, 'Solo'), await seedUser(t, 'Asker')]
    const club = await seedClub(t, 'Solo FC', solo)
    await seedMember(t, club, asker, 'pending_approval')
    const ctx = ctxOf(club, solo, 'admin')
    const post = await createMatchPost(
      t.db,
      ctx,
      {
        venueId: null,
        pitchType: 'seven_a_side',
        startsAt: at(48).toISOString(),
        endsAt: at(49.5).toISOString(),
        venueName: 'Pitch',
        venueLocation: { lat: 10.78, lng: 106.7 },
        levelMin: 1,
        levelMax: 2,
        feeSplit: 'split_even',
        pitchFee: 600_000,
        depositAmount: 0,
        visibility: 'public',
      },
      T0,
    )
    await openMatchPost(t.db, ctx, post.id, T0)
    expect((await preview(solo)).blockers).toMatchObject([{ kind: 'club_match', clubId: club }])
    await blocked(solo)
    const later = at(60)
    expect(await preview(solo, later)).toMatchObject({
      blockers: [],
      closingClubs: [{ clubId: club, clubName: 'Solo FC' }],
    })
    const [before] = await t.raw.select().from(clubs).where(eq(clubs.id, club))
    await remove(solo, later)
    const [after] = await t.raw.select().from(clubs).where(eq(clubs.id, club))
    expect(after!.isPublic).toBe(false)
    expect(after!.inviteCode).not.toBe(before!.inviteCode)
    expect(await t.raw.select().from(clubMembers).where(eq(clubMembers.clubId, club))).toEqual([])
    // The record of the match stays.
    expect(await t.raw.select().from(matchPosts).where(eq(matchPosts.id, post.id))).toHaveLength(1)
    expect(await row(asker)).not.toBeNull()
  })
})

describe('games', () => {
  test('a place to come is given up, and the next in line gets the offer', async () => {
    const [host, goer, waiter] = [
      await seedUser(t, 'Host Wait'),
      await seedUser(t, 'Goer Gone'),
      await seedUser(t, 'Waiter'),
    ]
    const g = await createGame(t.db, as(host), game({ capacity: 2 }), T0)
    await joinGame(t.db, as(goer), g.id, {}, T0)
    const filler = await seedUser(t, 'Filler')
    const f = await joinGame(t.db, as(filler), g.id, {}, T0)
    const w = await joinGame(t.db, as(waiter), g.id, {}, T0)
    const taken = f.taken
    expect([f.myPlace!.state, w.myPlace!.state]).toContain('waitlisted')
    expect((await preview(goer)).upcomingPlaces).toBe(1)
    await remove(goer)
    const [r] = await t.raw.select().from(games).where(eq(games.id, g.id))
    const live = await t.raw.execute(
      sql`select state, count(*)::int as n from game_places where game_id = ${g.id} and state in ('confirmed','offered','waitlisted') group by state`,
    )
    const n = Object.fromEntries(
      (live.rows as { state: string; n: number }[]).map((x) => [x.state, x.n]),
    )
    // The counters are what the places say.
    expect(r).toMatchObject({
      confirmedCount: n.confirmed ?? 0,
      offeredCount: n.offered ?? 0,
      waitlistCount: n.waitlisted ?? 0,
    })
    expect(r!.offeredCount).toBeGreaterThan(0)
    expect(r!.confirmedCount + r!.offeredCount).toBe(taken)
    expect(r!.memberIds).not.toContain(goer)
    const text = JSON.stringify(
      (await t.raw.execute(sql`select * from game_events where game_id = ${g.id}`)).rows,
    )
    expect(text).not.toContain('Goer Gone')
    expect(text).not.toContain(goer)
  })

  test('a game that is over stays for the others, and nothing in it names the person', async () => {
    const [host, player] = [await seedUser(t, 'Host Past'), await seedUser(t, 'Player Past')]
    await setOrganiserPaymentAccount(t.db, as(host), {
      bankBin: '970436',
      accountNumber: '0011223344',
      accountName: 'HOST PAST',
    })
    const g = await createGame(
      t.db,
      as(host),
      game({ pricePerPerson: 40_000, note: 'Call Host Past', capacity: 4 }),
      T0,
    )
    await joinGame(t.db, as(player), g.id, {}, T0)
    await runGameSweep(t.db, { now: at(51) })
    await remove(host, at(52))
    const seen = await getGame(t.db, as(player), g.id)
    expect(seen).toMatchObject({ id: g.id, viewerRole: 'player', organiserName: '', note: null })
    expect(seen.myPlace).not.toBeNull()
    const all = JSON.stringify([
      (await t.raw.execute(sql`select * from games where id = ${g.id}`)).rows,
      (await t.raw.execute(sql`select * from game_places where game_id = ${g.id}`)).rows,
      (await t.raw.execute(sql`select * from game_events where game_id = ${g.id}`)).rows,
    ])
    for (const trace of [host, 'Host Past', 'HOST PAST', '0011223344'])
      expect(all).not.toContain(trace)
    // Nobody can receive it any more, so nobody owes it.
    const due = await t.raw
      .select({ amountDue: gamePlaces.amountDue })
      .from(gamePlaces)
      .where(eq(gamePlaces.gameId, g.id))
    expect(due.length).toBeGreaterThan(0)
    expect(due.every((d) => d.amountDue === 0)).toBe(true)
    // A player who leaves later takes only their own name out of the same game.
    await remove(player, at(53))
    const [r] = await t.raw.select().from(games).where(eq(games.id, g.id))
    expect(r!.memberIds).not.toContain(player)
    expect(JSON.stringify(r)).not.toContain('Player Past')
  })

  test('the organiser of a game cannot be changed by any other code', async () => {
    const [host, other] = [await seedUser(t, 'Host Fixed'), await seedUser(t, 'Other')]
    const g = await createGame(t.db, as(host), game(), T0)
    const change = (setting: string, role: string, userId = '') =>
      t.raw.transaction(async (tx) => {
        await tx.execute(sql.raw(`set local role ${role}`))
        await tx.execute(
          sql`select set_config('app.forget_user', ${setting}, true), set_config('app.user_id', ${userId}, true)`,
        )
        await tx.update(games).set({ organiserId: other }).where(eq(games.id, g.id))
      })
    await expect(change('', 'scm_game_system')).rejects.toThrow()
    await expect(change(other, 'scm_game_system')).rejects.toThrow()
    await expect(change(host, 'scm_app', host)).rejects.toThrow()
  })
})

describe('the rest', () => {
  test('a card, a debt and a photo: told before, gone or noted after', async () => {
    const [admin, me] = [await seedUser(t, 'Fund Admin'), await seedUser(t, 'Debtor')]
    const club = await seedClub(t, 'Fund FC', admin)
    await seedMember(t, club, me)
    await assignPenalty(t.db, ctxOf(club, admin, 'admin'), {
      userId: me,
      amount: 50_000,
      reason: 'Late',
    })
    await upsertPlayerProfile(t.db, as(me), {
      displayName: 'Debtor',
      positions: ['MID'],
      acceptedTermsVersion: PLAYER_CARD_TERMS_VERSION,
    })
    await t.raw
      .update(users)
      .set({ photoKey: `avatars/${me}/a.jpg` })
      .where(eq(users.id, me))
    expect(await preview(me)).toMatchObject({ blockers: [], owed: 50_000 })
    await remove(me)
    expect(await row(me)).toBeNull()
    expect(await t.raw.select().from(paymentRecords).where(eq(paymentRecords.userId, me))).toEqual(
      [],
    )
    const { rows } = await t.raw.execute(
      sql`select count(*)::int as n from player_profiles where user_id = ${me}`,
    )
    expect(rows[0]).toEqual({ n: 0 })
    expect(await getAccountDeletion(t.db, 'clerk_Debtor')).toEqual({
      photoKey: `avatars/${me}/a.jpg`,
      finished: false,
    })
    await expect(remove(me)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('a session that is still valid cannot bring the account back; the same email can sign up again', async () => {
    const email = 'comeback@example.test'
    const first = await upsertUserFromIdentity(t.db, { clerkId: 'user_a', email, name: 'Come' })
    await remove(first.id)
    await expect(
      upsertUserFromIdentity(t.db, { clerkId: 'user_a', email, name: 'Come' }),
    ).rejects.toBeInstanceOf(AccountDeletedError)
    expect(await getUserIdByClerkId(t.db, 'user_a')).toBeNull()
    await markPhotoDeleted(t.db, 'user_a')
    await finishAccountDeletion(t.db, 'user_a', T0)
    expect(await getAccountDeletion(t.db, 'user_a')).toEqual({ photoKey: null, finished: true })
    const again = await upsertUserFromIdentity(t.db, { clerkId: 'user_b', email, name: 'Come' })
    expect(again.id).not.toBe(first.id)
    // The next deletion a day later forgets the note.
    await finishAccountDeletion(t.db, 'nobody', at(25))
    expect(
      await t.raw.select().from(accountDeletions).where(eq(accountDeletions.clerkId, 'user_a')),
    ).toEqual([])
  })

  test('a failure in the middle leaves everything as it was', async () => {
    const me = await seedUser(t, 'Rolled Back')
    const g = await createGame(t.db, as(await seedUser(t, 'Host Roll')), game({ capacity: 4 }), T0)
    await joinGame(t.db, as(me), g.id, {}, T0)
    await t.raw.execute(sql`create function refuse() returns trigger language plpgsql as
      $$ begin raise exception 'no'; end $$`)
    await t.raw.execute(
      sql`create trigger refuse before delete on users for each row execute function refuse()`,
    )
    await expect(remove(me)).rejects.toThrow()
    await t.raw.execute(sql`drop trigger refuse on users`)
    expect(await row(me)).not.toBeNull()
    expect(await getAccountDeletion(t.db, 'clerk_Rolled Back')).toBeNull()
    expect((await getGame(t.db, as(me), g.id)).myPlace?.state).toBe('confirmed')
    await remove(me)
    expect(await row(me)).toBeNull()
  })

  test('scm_app sees nothing of the deletions', async () => {
    await expect(
      t.raw.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_app`)
        await tx.select().from(accountDeletions)
      }),
    ).rejects.toThrow()
  })
})

describe('the address', () => {
  test('follows the identity provider for this Clerk user only', async () => {
    const a = await seedUser(t, 'Mail A')
    const b = await seedUser(t, 'Mail B')
    expect(
      await syncUserEmail(t.db, { clerkId: 'clerk_Mail A', email: ' New@Example.test ' }),
    ).toBe(true)
    expect((await row(a))!.email).toBe('new@example.test')
    expect((await row(b))!.email).toBe('mail.b@example.test')
    expect(await syncUserEmail(t.db, { clerkId: 'clerk_Mail A', email: 'new@example.test' })).toBe(
      false,
    )
    expect(await isEmailTaken(t.db, as(b), 'NEW@example.test')).toBe(true)
    expect(await isEmailTaken(t.db, as(a), 'new@example.test')).toBe(false)
    expect(await getEmailHolder(t.db, 'new@example.test')).toBe('clerk_Mail A')
    await expect(
      syncUserEmail(t.db, { clerkId: 'clerk_Mail B', email: 'new@example.test' }),
    ).rejects.toBeInstanceOf(IdentityConflictError)
    expect((await row(b))!.email).toBe('mail.b@example.test')
  })
})
