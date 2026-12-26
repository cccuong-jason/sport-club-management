/** What a player said suits them (ADR 0064): partial saves, one row, theirs only, gone with them. */
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withUser } from '../src/db/client'
import { playerPreferences } from '../src/db/player-preferences-schema'
import { getPlayerPreferences, savePlayerPreferences } from '../src/player-preferences'
import { deleteUserAccount } from '../src/venue-verification/repository'
import { createTestDb, seedUser, type TestDb } from './helpers/db'

let t: TestDb
let alice: { userId: string }
let bob: { userId: string }
const at = (minute: number) => new Date(Date.UTC(2026, 11, 25, 3, minute))

beforeAll(async () => {
  t = await createTestDb()
  alice = { userId: await seedUser(t, 'Alice') }
  bob = { userId: await seedUser(t, 'Bob') }
})
afterAll(async () => {
  await t?.close()
})

describe('saving', () => {
  test('nothing before an answer; a save keeps what it does not name', async () => {
    expect(await getPlayerPreferences(t.db, alice)).toBeNull()
    await savePlayerPreferences(t.db, alice, { sports: ['badminton', 'football', 'badminton'] })
    expect(await savePlayerPreferences(t.db, alice, { suitLevel: 2 })).toEqual({
      sports: ['badminton', 'football'],
      suitLevel: 2,
      onboarding: null,
      onboardedAt: null,
      figure: null,
    })
    expect(await savePlayerPreferences(t.db, alice, { suitLevel: null })).toMatchObject({
      sports: ['badminton', 'football'],
      suitLevel: null,
    })
  })

  test('a figure is kept, changed and given back; nothing else moves with it', async () => {
    const before = await getPlayerPreferences(t.db, alice)
    expect(await savePlayerPreferences(t.db, alice, { figure: 3 })).toEqual({
      ...before,
      figure: 3,
    })
    expect(await savePlayerPreferences(t.db, alice, { figure: 12 })).toMatchObject({ figure: 12 })
    // A save that does not speak of the figure leaves it.
    expect(await savePlayerPreferences(t.db, alice, { suitLevel: null })).toMatchObject({
      figure: 12,
    })
    expect(await savePlayerPreferences(t.db, alice, { figure: null })).toEqual(before)
  })

  test('put off, then finished; finished stays finished and keeps its time', async () => {
    const save = (onboarding: 'finished' | 'skipped', minute: number) =>
      savePlayerPreferences(t.db, alice, { onboarding }, at(minute))
    expect(await save('skipped', 1)).toMatchObject({ onboardedAt: at(1).toISOString() })
    expect(await save('skipped', 2)).toMatchObject({ onboardedAt: at(1).toISOString() })
    const finished = { onboarding: 'finished', onboardedAt: at(3).toISOString() }
    expect(await save('finished', 3)).toMatchObject(finished)
    expect(await save('skipped', 4)).toMatchObject(finished)
    expect(await save('finished', 5)).toMatchObject(finished)
  })

  test('a double press makes one row', async () => {
    const both = await Promise.all(
      [1, 2].map(() =>
        savePlayerPreferences(t.db, bob, { sports: ['tennis'], onboarding: 'finished' }),
      ),
    )
    expect(both[0]!.sports).toEqual(['tennis'])
    const rows = await t.raw
      .select()
      .from(playerPreferences)
      .where(eq(playerPreferences.userId, bob.userId))
    expect(rows).toHaveLength(1)
  })

  test('refuses what is not an answer, a position above all', async () => {
    for (const bad of [
      { suitLevel: 5 },
      { figure: 0 },
      { figure: 13 },
      { figure: 1.5 },
      { sports: ['Not a sport!'] },
      { area: 'phu-nhuan' },
      { lat: 10.7, lng: 106.7 },
    ])
      await expect(savePlayerPreferences(t.db, alice, bad as object)).rejects.toThrow()
  })
})

describe('whose it is', () => {
  test('nobody reads or writes the row of somebody else', async () => {
    const seen = await withUser(t.db, bob, (tx) => tx.select().from(playerPreferences))
    expect(seen.map((r) => r.userId)).toEqual([bob.userId])
    const changed = await withUser(t.db, bob, (tx) =>
      tx
        .update(playerPreferences)
        .set({ suitLevel: 4, figure: 5 })
        .where(eq(playerPreferences.userId, alice.userId))
        .returning(),
    )
    expect(changed).toEqual([])
    await expect(
      withUser(t.db, { userId: await seedUser(t, 'Eve') }, (tx) =>
        tx.insert(playerPreferences).values({ userId: bob.userId }).onConflictDoNothing(),
      ),
    ).rejects.toThrow()
  })

  test('it goes with the account', async () => {
    await deleteUserAccount(t.db, { kind: 'operator', id: 'op' }, bob.userId)
    const { rows } = await t.raw.execute(
      sql`select 1 from player_preferences where user_id = ${bob.userId}`,
    )
    expect(rows).toEqual([])
  })
})
