/**
 * Users coming and going (ADR 0041): concurrent first sign-ins create one row; deleting a
 * user who owned a venue clears `owner_claimed` (at once through deleteUserAccount, and by
 * the daily truth job's safety net for deletions made any other way).
 */
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { users } from '../src/db/schema'
import { venueClaims } from '../src/db/venue-verification-schema'
import { venues } from '../src/db/venue-schema'
import { IdentityConflictError } from '../src/domain/identity'
import { getUserIdByClerkId, upsertUserFromIdentity } from '../src/repositories/users'
import { recomputeVenueTruth } from '../src/venue-truth/repository'
import { deleteUserAccount } from '../src/venue-verification/repository'
import { createTestDb, seedUser, seedVenue, type TestDb } from './helpers/db'

let t: TestDb
const OP = { kind: 'operator' as const, id: 'op-anna' }
const NOW = new Date('2027-06-01T00:00:00Z')

beforeAll(async () => {
  t = await createTestDb()
})

afterAll(async () => {
  await t?.close()
})

describe('sign-up on the first call', () => {
  test('concurrent first calls for one identity create one user', async () => {
    const identity = { clerkId: 'user_race', email: 'Race@Example.test', name: 'Racer' }
    const ids = await Promise.all(
      Array.from({ length: 12 }, () => upsertUserFromIdentity(t.db, identity)),
    )
    expect(new Set(ids.map((r) => r.id)).size).toBe(1)
    const rows = await t.raw.select().from(users).where(eq(users.clerkId, 'user_race'))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.email).toBe('race@example.test')
    expect(await getUserIdByClerkId(t.db, 'user_race')).toBe(ids[0]!.id)
  })

  test('a member pre-created by email is linked; replays are idempotent', async () => {
    const [pre] = await t.raw
      .insert(users)
      .values({ name: 'Pre', email: 'pre@example.test' })
      .returning({ id: users.id })
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        upsertUserFromIdentity(t.db, {
          clerkId: 'user_pre',
          email: 'pre@example.test',
          name: 'Pre',
        }),
      ),
    )
    expect(results.every((r) => r.id === pre!.id)).toBe(true)
  })

  test('an email linked to another identity is refused with a code', async () => {
    await upsertUserFromIdentity(t.db, {
      clerkId: 'user_one',
      email: 'one@example.test',
      name: 'One',
    })
    const err = await upsertUserFromIdentity(t.db, {
      clerkId: 'user_two',
      email: 'one@example.test',
      name: 'Two',
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(IdentityConflictError)
    expect(err).toMatchObject({ code: 'conflict', problemCode: 'identity_email_conflict' })
  })

  test('an identity whose email changed keeps its user', async () => {
    const a = await upsertUserFromIdentity(t.db, {
      clerkId: 'user_mv',
      email: 'old@example.test',
      name: 'Mv',
    })
    const b = await upsertUserFromIdentity(t.db, {
      clerkId: 'user_mv',
      email: 'new@example.test',
      name: 'Mv',
    })
    expect(b.id).toBe(a.id)
  })
})

async function ownedVenue(id: string, owner: string) {
  await seedVenue(t, id)
  await t.raw.insert(venueClaims).values({
    venueId: id,
    userId: owner,
    status: 'verified',
    channel: 'sms',
    destination: '+84901234567',
    verifiedAt: NOW,
  })
  await t.raw.update(venues).set({ ownerClaimed: true }).where(eq(venues.id, id))
}
const ownerClaimed = async (id: string) =>
  (await t.raw.select({ v: venues.ownerClaimed }).from(venues).where(eq(venues.id, id)))[0]!.v

describe('deleting a venue owner', () => {
  test('deleteUserAccount clears owner_claimed and recomputes, in one transaction', async () => {
    const owner = await seedUser(t, 'Owner', { verifiedPhone: false })
    const v1 = 'a1000000-3f2a-4c55-9a51-000000000001'
    const v2 = 'a2000000-3f2a-4c55-9a51-000000000002'
    await ownedVenue(v1, owner)
    await ownedVenue(v2, owner)
    const r = await deleteUserAccount(t.db, OP, owner, { now: NOW })
    expect(r.venueIds).toEqual([v1, v2])
    expect(await ownerClaimed(v1)).toBe(false)
    expect(await ownerClaimed(v2)).toBe(false)
    expect(await t.raw.select().from(users).where(eq(users.id, owner))).toEqual([])
    await expect(deleteUserAccount(t.db, OP, owner, { now: NOW })).rejects.toMatchObject({
      code: 'not_found',
    })
    await expect(deleteUserAccount(t.db, OP, 'nope')).rejects.toMatchObject({ code: 'not_found' })
  })

  test('a user without claims is just deleted', async () => {
    const u = await seedUser(t, 'Plain', { verifiedPhone: false })
    // The real clock by default.
    expect(await deleteUserAccount(t.db, OP, u)).toEqual({ venueIds: [] })
  })

  test('the daily job repairs a deletion made elsewhere', async () => {
    const owner = await seedUser(t, 'Owner2', { verifiedPhone: false })
    const v3 = 'a3000000-3f2a-4c55-9a51-000000000003'
    await ownedVenue(v3, owner)
    // Deleted behind the application's back (SQL console): the flag is stale.
    await t.raw.delete(users).where(eq(users.id, owner))
    expect(await ownerClaimed(v3)).toBe(true)
    const r = await recomputeVenueTruth(t.db, { kind: 'service', id: 'job' }, { now: NOW })
    expect(r.ownerClaimedFixed).toBe(1)
    expect(await ownerClaimed(v3)).toBe(false)
    const again = await recomputeVenueTruth(t.db, { kind: 'service', id: 'job' }, { now: NOW })
    expect(again.ownerClaimedFixed).toBe(0)
  })
})
