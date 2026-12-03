/**
 * Obligation reference collisions: the insert retries with a fresh code
 * inside a savepoint, gives up after five attempts, and never retries other
 * unique violations.
 */
import type { MatchPostInput } from '@scm/contract'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type * as Reference from '../src/matches/domain/reference'
import * as m from '../src/matches/repository'
import { createTestDb, ctxOf, seedClub, seedUser, type TestDb } from './helpers/db'

const forced = vi.hoisted(() => ({ codes: [] as string[] }))

vi.mock('../src/matches/domain/reference', async (importOriginal) => {
  const real = await importOriginal<typeof Reference>()
  return {
    ...real,
    generateReferenceCode: (...args: Parameters<typeof real.generateReferenceCode>) =>
      args[1] === real.OBLIGATION_REFERENCE_PREFIX && forced.codes.length > 0
        ? forced.codes.shift()!
        : real.generateReferenceCode(...args),
  }
})

let t: TestDb
const H = 3_600_000
const T0 = new Date('2027-05-01T00:00:00Z')
const at = (hours: number) => new Date(T0.getTime() + hours * H)
type Club = { id: string; admin: string }
let host: Club
let guest: Club
const admin = (c: Club) => ctxOf(c.id, c.admin, 'admin')

const post: MatchPostInput = {
  venueName: 'Pitch 9',
  startsAt: at(120).toISOString(),
  endsAt: at(121.5).toISOString(),
  pitchType: 'five_a_side',
  levelMin: 1,
  levelMax: 5,
  feeSplit: 'split_even',
  depositAmount: 100_000,
}

async function club(name: string, account: string): Promise<Club> {
  const a = await seedUser(t, `${name}Admin`)
  const c = { id: await seedClub(t, `${name} FC`, a), admin: a }
  await m.setPaymentAccount(t.db, admin(c), {
    bankBin: '970436',
    accountNumber: account,
    accountName: `${name.toUpperCase()} ADMIN`,
  })
  return c
}

async function confirmed() {
  const d = await m.createMatchPost(t.db, admin(host), post, at(0))
  await m.openMatchPost(t.db, admin(host), d.id, at(0))
  const g = await m.acceptMatchPost(t.db, admin(guest), d.shareToken, at(1))
  await m.confirmDepositReceived(t.db, admin(host), d.id, g.deposits[0]!.id, at(2))
  return d.id
}

beforeAll(async () => {
  t = await createTestDb()
  host = await club('Clash', '30003000')
  guest = await club('Clasp', '40004000')
})

afterAll(async () => {
  await t?.close()
})

describe('obligation reference collisions', () => {
  test('a taken code is retried with a fresh one', async () => {
    forced.codes.push('RFTAKEN0001')
    const first = await m.cancelMatch(t.db, admin(host), await confirmed(), at(10))
    expect(first.obligations[0]!.referenceCode).toBe('RFTAKEN0001')

    forced.codes.push('RFTAKEN0001', 'RFTAKEN0001')
    const second = await m.cancelMatch(t.db, admin(host), await confirmed(), at(10))
    expect(forced.codes).toEqual([])
    expect(second.obligations[0]!.referenceCode).toMatch(/^RF[0-9A-Z]{9}$/)
    expect(second.obligations[0]!.referenceCode).not.toBe('RFTAKEN0001')
    expect(second.status).toBe('cancelled_by_host')
  })

  test('five collisions in a row abort the whole cancel', async () => {
    const id = await confirmed()
    forced.codes.push(...Array<string>(5).fill('RFTAKEN0001'))
    await expect(m.cancelMatch(t.db, admin(host), id, at(10))).rejects.toThrow()
    expect(forced.codes).toEqual([])
    const v = await m.getClubMatch(t.db, admin(host), id, at(10))
    expect(v).toMatchObject({ status: 'confirmed', obligations: [] })
  })
})
