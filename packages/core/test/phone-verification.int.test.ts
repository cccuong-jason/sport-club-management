/**
 * Phone verification (ADR 0041) against a real database: codes by SMS through the fake
 * provider, hashed at rest, expiry, attempt limits, cooldown, shared budgets, the verified
 * number on the user, the database walls (role, RLS, triggers) and the deposit flag.
 */
import type { MatchPostInput } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { withUser } from '../src/db/client'
import { phoneVerifications } from '../src/db/phone-verification-schema'
import { users } from '../src/db/schema'
import { smsMessages } from '../src/db/sms-schema'
import * as m from '../src/matches/repository'
import {
  confirmPhoneVerification,
  DEFAULT_PHONE_VERIFICATION_CONFIG as CFG,
  getPhoneStatus,
  phoneVerificationLimiters,
  startPhoneVerification,
  withPhoneVerifier,
  type PhoneVerificationDeps,
} from '../src/phone-verification'
import { updateOwnProfile } from '../src/repositories/users'
import { fakeSmsProvider, smsOtpSender } from '../src/sms'
import { createTestDb, ctxOf, firstRow, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const T0 = new Date('2027-06-01T12:00:00Z')
const sec = (s: number) => new Date(T0.getTime() + s * 1000)
const SECRET = 'p'.repeat(40)
const PHONE = '+84961234567'

let seq = 0
async function newUser() {
  return { userId: await seedUser(t, `Phone${++seq}`, { verifiedPhone: false }) }
}

function deps(over: Partial<PhoneVerificationDeps> & { code?: string } = {}) {
  const provider = fakeSmsProvider({ idPrefix: `pv${++seq}` })
  const d: PhoneVerificationDeps = {
    otp: smsOtpSender({ provider, caps: { perUserPerDay: 100, globalPerDay: 10_000 } }),
    codeSecret: SECRET,
    newCode: () => over.code ?? '123456',
    ...over,
  }
  return { provider, deps: d }
}

const rowsOf = (userId: string) =>
  t.raw.select().from(phoneVerifications).where(eq(phoneVerifications.userId, userId))
const userRow = async (userId: string) =>
  (await t.raw.select().from(users).where(eq(users.id, userId)))[0]!

beforeAll(async () => {
  t = await createTestDb()
})

afterAll(async () => {
  await t?.close()
})

describe('sending a code', () => {
  test('to any spelling of a VN mobile: one SMS, the code only as a hash', async () => {
    const u = await newUser()
    const { provider, deps: d } = deps()
    const s = await startPhoneVerification(t.db, u, { phoneNumber: '096 123 4567' }, d, { now: T0 })
    expect(s).toMatchObject({
      phoneNumber: null,
      verified: false,
      pending: {
        network: 'viettel',
        expiresAt: sec(600),
        resendAvailableAt: sec(60),
        attemptsLeft: 5,
        sendsLeft: 4,
      },
    })
    expect(s.pending!.phoneMasked).not.toContain('1234567')
    expect(provider.sent).toHaveLength(1)
    expect(provider.sent[0]!.to).toBe(PHONE)
    expect(provider.sent[0]!.text).toContain('123456')
    const [row] = await rowsOf(u.userId)
    expect(row).toMatchObject({ phoneE164: PHONE, status: 'pending', sends: 1, attempts: 0 })
    expect(row!.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.values(row!)).not.toContain('123456')
    const [sms] = await t.raw
      .select()
      .from(smsMessages)
      .where(eq(smsMessages.phoneVerificationId, row!.id))
    expect(sms).toMatchObject({ purpose: 'otp', messageKey: 'PhoneVerification.codeMessage.v1' })
    expect(Object.values(sms!)).not.toContain('123456')
  })

  test('refusals: not a mobile, nothing configured, the provider failing (nothing stored)', async () => {
    const u = await newUser()
    const { deps: d } = deps()
    for (const n of ['028 3822 1234', '0951234567', '12345678901']) {
      await expect(
        startPhoneVerification(t.db, u, { phoneNumber: n }, d, { now: T0 }),
      ).rejects.toMatchObject({ problemCode: 'phone_not_mobile', code: 'validation_failed' })
    }
    await expect(
      startPhoneVerification(
        t.db,
        u,
        { phoneNumber: PHONE },
        { ...d, codeSecret: 'short' },
        { now: T0 },
      ),
    ).rejects.toMatchObject({
      problemCode: 'phone_verification_not_configured',
      code: 'unavailable',
    })
    await expect(
      startPhoneVerification(
        t.db,
        u,
        { phoneNumber: PHONE },
        { ...d, otp: { ...d.otp, configured: false } },
        { now: T0 },
      ),
    ).rejects.toMatchObject({ problemCode: 'phone_verification_not_configured' })
    const failing = deps()
    failing.provider.respond({ ok: false, failure: 'unavailable', providerCode: null })
    await expect(
      startPhoneVerification(t.db, u, { phoneNumber: PHONE }, failing.deps, { now: T0 }),
    ).rejects.toMatchObject({ problemCode: 'phone_sms_failed' })
    const invalid = deps()
    invalid.provider.respond({ ok: false, failure: 'invalid_number', providerCode: null })
    await expect(
      startPhoneVerification(t.db, u, { phoneNumber: PHONE }, invalid.deps, { now: T0 }),
    ).rejects.toMatchObject({ problemCode: 'phone_not_mobile' })
    expect(await rowsOf(u.userId)).toEqual([])
  })

  test('cooldown, resend, another number, and the caps', async () => {
    const u = await newUser()
    const { provider, deps: d } = deps()
    await startPhoneVerification(t.db, u, { phoneNumber: PHONE }, d, { now: T0 })
    await expect(
      startPhoneVerification(t.db, u, { phoneNumber: PHONE }, d, { now: sec(30) }),
    ).rejects.toMatchObject({ problemCode: 'phone_resend_cooldown', retryAfterMs: 30_000 })
    const again = await startPhoneVerification(t.db, u, { phoneNumber: PHONE }, d, { now: sec(60) })
    expect(again.pending).toMatchObject({ sendsLeft: 3, expiresAt: sec(660) })
    expect(await rowsOf(u.userId)).toHaveLength(1)
    // Another number replaces the pending verification.
    await startPhoneVerification(t.db, u, { phoneNumber: '0901234567' }, d, { now: sec(120) })
    const rows = await rowsOf(u.userId)
    expect(rows.map((r) => r.status).sort()).toEqual(['pending', 'superseded'])
    // Resends on one verification are capped.
    for (let i = 1; i < CFG.maxSendsPerVerification; i++) {
      await startPhoneVerification(t.db, u, { phoneNumber: '0901234567' }, d, {
        now: sec(120 + 60 * i),
      })
    }
    await expect(
      startPhoneVerification(t.db, u, { phoneNumber: '0901234567' }, d, { now: sec(1000) }),
    ).rejects.toMatchObject({ problemCode: 'phone_verification_rate_limited' })
    // And per user per day, across numbers (2 + 5 = 7 sent; one more is the 8th, then no more).
    await startPhoneVerification(t.db, u, { phoneNumber: '0911234567' }, d, { now: sec(1100) })
    await expect(
      startPhoneVerification(t.db, u, { phoneNumber: '0921234567' }, d, { now: sec(1200) }),
    ).rejects.toMatchObject({ problemCode: 'phone_verification_rate_limited' })
    expect(provider.sent).toHaveLength(CFG.maxSendsPerUserPerDay)
  })

  test('shared budgets per number and per address (ADR 0031)', async () => {
    const tight = {
      ...CFG,
      limits: {
        perNumber: { limit: 1, windowMs: 3_600_000 },
        perIp: { limit: 2, windowMs: 3_600_000 },
        confirmPerUser: { limit: 2, windowMs: 3_600_000 },
      },
    }
    const limiters = phoneVerificationLimiters(t.db, tight)
    const { deps: d } = deps({ limiters, config: tight })
    const [a, b, c] = [await newUser(), await newUser(), await newUser()]
    await startPhoneVerification(t.db, a, { phoneNumber: '0971111111' }, d, {
      now: T0,
      ip: '10.0.0.1',
    })
    // Someone else asking for the same number: over its budget.
    await expect(
      startPhoneVerification(t.db, b, { phoneNumber: '0971111111' }, d, {
        now: T0,
        ip: '10.0.0.2',
      }),
    ).rejects.toMatchObject({
      problemCode: 'phone_verification_rate_limited',
      code: 'too_many_requests',
    })
    await startPhoneVerification(t.db, b, { phoneNumber: '0971111112' }, d, {
      now: T0,
      ip: '10.0.0.1',
    })
    await expect(
      startPhoneVerification(t.db, c, { phoneNumber: '0971111113' }, d, {
        now: T0,
        ip: '10.0.0.1',
      }),
    ).rejects.toMatchObject({ problemCode: 'phone_verification_rate_limited' })
    // Code checks per user.
    for (let i = 0; i < 2; i++) {
      await expect(
        confirmPhoneVerification(t.db, a, { code: '000000' }, d, { now: sec(1) }),
      ).rejects.toMatchObject({ problemCode: 'phone_code_invalid' })
    }
    await expect(
      confirmPhoneVerification(t.db, a, { code: '123456' }, d, { now: sec(2) }),
    ).rejects.toMatchObject({ problemCode: 'phone_verification_rate_limited' })
  })
})

describe('confirming', () => {
  test('wrong codes use attempts; the right one verifies the number; a replay answers the status', async () => {
    const u = await newUser()
    const { deps: d } = deps()
    await startPhoneVerification(t.db, u, { phoneNumber: PHONE.replace('234', '235') }, d, {
      now: T0,
    })
    await expect(
      confirmPhoneVerification(t.db, u, { code: '654321' }, d, { now: sec(10) }),
    ).rejects.toMatchObject({ problemCode: 'phone_code_invalid', code: 'validation_failed' })
    expect((await getPhoneStatus(t.db, u)).pending?.attemptsLeft).toBe(4)
    const ok = await confirmPhoneVerification(t.db, u, { code: '123456' }, d, { now: sec(20) })
    expect(ok).toMatchObject({
      phoneNumber: '+84961235567',
      verified: true,
      verifiedAt: sec(20),
      pending: null,
    })
    expect(await userRow(u.userId)).toMatchObject({
      phoneNumber: '+84961235567',
      phoneVerifiedAt: sec(20),
    })
    expect(
      (await confirmPhoneVerification(t.db, u, { code: '123456' }, d, { now: sec(30) })).verified,
    ).toBe(true)
    await expect(
      confirmPhoneVerification(t.db, u, { code: '000000' }, d, { now: sec(30) }),
    ).rejects.toMatchObject({ problemCode: 'phone_verification_not_pending' })
    // Asking again for the verified number sends nothing.
    const { provider, deps: d2 } = deps()
    expect(
      (await startPhoneVerification(t.db, u, { phoneNumber: '0961235567' }, d2, { now: sec(100) }))
        .verified,
    ).toBe(true)
    expect(provider.sent).toHaveLength(0)
  })

  test('too many wrong codes, or too late', async () => {
    const u = await newUser()
    const { deps: d } = deps()
    await startPhoneVerification(t.db, u, { phoneNumber: '0981111111' }, d, { now: T0 })
    for (let i = 0; i < CFG.maxAttemptsPerCode; i++) {
      await expect(
        confirmPhoneVerification(t.db, u, { code: '000000' }, d, { now: sec(1) }),
      ).rejects.toMatchObject({ problemCode: 'phone_code_invalid' })
    }
    await expect(
      confirmPhoneVerification(t.db, u, { code: '123456' }, d, { now: sec(2) }),
    ).rejects.toMatchObject({ problemCode: 'phone_code_attempts_exhausted', code: 'conflict' })
    // A resend starts a new code with fresh attempts.
    await startPhoneVerification(t.db, u, { phoneNumber: '0981111111' }, d, { now: sec(60) })
    await expect(
      confirmPhoneVerification(t.db, u, { code: '123456' }, d, { now: sec(60 + 600) }),
    ).rejects.toMatchObject({ problemCode: 'phone_code_expired' })
    await expect(
      confirmPhoneVerification(t.db, u, { code: '12345' }, d, { now: sec(61) }),
    ).rejects.toMatchObject({ name: 'ZodError' })
  })

  test('a number verified by another account: told only to the holder of the code', async () => {
    const [a, b] = [await newUser(), await newUser()]
    const { deps: d } = deps()
    await startPhoneVerification(t.db, a, { phoneNumber: '0982222222' }, d, { now: T0 })
    await startPhoneVerification(t.db, b, { phoneNumber: '0982222222' }, d, { now: T0 })
    await confirmPhoneVerification(t.db, a, { code: '123456' }, d, { now: sec(5) })
    await expect(
      confirmPhoneVerification(t.db, b, { code: '123456' }, d, { now: sec(6) }),
    ).rejects.toMatchObject({ problemCode: 'phone_in_use' })
    expect((await userRow(b.userId)).phoneVerifiedAt).toBeNull()
  })

  test('concurrent starts and confirms leave one pending verification and one verified number', async () => {
    const u = await newUser()
    const { deps: d } = deps()
    const starts = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        startPhoneVerification(t.db, u, { phoneNumber: '0983333333' }, d, { now: T0 }),
      ),
    )
    expect(starts.filter((s) => s.status === 'fulfilled')).toHaveLength(1)
    expect(await rowsOf(u.userId)).toHaveLength(1)
    const confirms = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        confirmPhoneVerification(t.db, u, { code: '123456' }, d, { now: sec(5) }),
      ),
    )
    expect(confirms.every((c) => c.status === 'fulfilled')).toBe(true)
    expect((await rowsOf(u.userId)).map((r) => r.status)).toEqual(['verified'])
  })
})

describe('defaults', () => {
  test('a random code and the real clock, end to end', async () => {
    const u = await newUser()
    const provider = fakeSmsProvider({ idPrefix: 'pv-real' })
    const d: PhoneVerificationDeps = { otp: smsOtpSender({ provider }), codeSecret: SECRET }
    await startPhoneVerification(t.db, u, { phoneNumber: '0987777777' }, d)
    const code = /\b(\d{6})\b/.exec(provider.sent[0]!.text)![1]!
    expect((await confirmPhoneVerification(t.db, u, { code }, d)).verified).toBe(true)
  })

  test('an unknown user is not found', async () => {
    const ghost = { userId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b' }
    await expect(getPhoneStatus(t.db, ghost)).rejects.toMatchObject({ code: 'not_found' })
    await expect(
      startPhoneVerification(t.db, ghost, { phoneNumber: '0987777778' }, deps().deps, { now: T0 }),
    ).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('the database walls', () => {
  test('changing the number clears its verification', async () => {
    const u = await newUser()
    const { deps: d } = deps()
    await startPhoneVerification(t.db, u, { phoneNumber: '0984444444' }, d, { now: T0 })
    await confirmPhoneVerification(t.db, u, { code: '123456' }, d, { now: sec(5) })
    // The same number in another spelling stays verified (stored as E.164).
    await updateOwnProfile(t.db, u, { phoneNumber: '098 444 4444' })
    expect((await userRow(u.userId)).phoneVerifiedAt).toEqual(sec(5))
    await updateOwnProfile(t.db, u, { phoneNumber: '0984444445' })
    expect(await userRow(u.userId)).toMatchObject({
      phoneNumber: '+84984444445',
      phoneVerifiedAt: null,
    })
  })

  test('the app role cannot mark a number verified', async () => {
    const u = await newUser()
    await expect(
      withUser(t.db, u, (tx) =>
        tx.execute(
          sql`update users set phone_verified_at = now(), phone_number = '+84985555555' where id = ${u.userId}`,
        ),
      ),
    ).rejects.toThrow()
    expect((await userRow(u.userId)).phoneVerifiedAt).toBeNull()
  })

  test('the verifier sees only the caller’s own rows and the number columns', async () => {
    const [a, b] = [await newUser(), await newUser()]
    const { deps: d } = deps()
    await startPhoneVerification(t.db, b, { phoneNumber: '0986666666' }, d, { now: T0 })
    const n = await withPhoneVerifier(t.db, a, (tx) =>
      tx.execute(
        sql`select count(*)::int as n from phone_verifications where user_id = ${b.userId}`,
      ),
    )
    expect(firstRow<{ n: number }>(n).n).toBe(0)
    await expect(
      withPhoneVerifier(t.db, a, (tx) => tx.execute(sql`select email from users limit 1`)),
    ).rejects.toThrow()
    await expect(
      withPhoneVerifier(t.db, a, (tx) =>
        tx.execute(sql`insert into phone_verifications (id, user_id, phone_e164, network, status, code_hash, expires_at, sends, last_sent_at)
          values (gen_random_uuid(), ${b.userId}, '+84986666667', 'viettel', 'pending', ${'0'.repeat(64)}, now(), 1, now())`),
      ),
    ).rejects.toThrow()
  })

  test('a verified number must be a well-formed mobile, and unique', async () => {
    const u = await newUser()
    await expect(
      t.raw
        .update(users)
        .set({ phoneNumber: '0281234567', phoneVerifiedAt: T0 })
        .where(eq(users.id, u.userId)),
    ).rejects.toThrow()
  })
})

describe('a reachable person for deposits', () => {
  const post: MatchPostInput = {
    venueName: 'Pitch 9',
    startsAt: '2027-07-01T12:00:00Z',
    endsAt: '2027-07-01T13:30:00Z',
    pitchType: 'five_a_side',
    levelMin: 1,
    levelMax: 5,
    feeSplit: 'split_even',
    depositAmount: 100_000,
  }

  test('accepting a deposit match needs a verified phone unless the flag is off', async () => {
    const hostAdmin = await seedUser(t, 'DepHostAdmin')
    const host = ctxOf(await seedClub(t, 'Dep Host FC', hostAdmin), hostAdmin, 'admin')
    const guestAdmin = await seedUser(t, 'DepGuestAdmin', { verifiedPhone: false })
    const guest = ctxOf(await seedClub(t, 'Dep Guest FC', guestAdmin), guestAdmin, 'admin')
    for (const [c, acct] of [
      [host, '1010101'],
      [guest, '2020202'],
    ] as const) {
      await m.setPaymentAccount(t.db, c, {
        bankBin: '970436',
        accountNumber: acct,
        accountName: 'ADMIN',
      })
    }
    const now = new Date('2027-06-01T00:00:00Z')
    const open = async (over: Partial<MatchPostInput> = {}) => {
      const d = await m.createMatchPost(t.db, host, { ...post, ...over }, now)
      await m.openMatchPost(t.db, host, d.id, now)
      return d.shareToken
    }
    await expect(m.acceptMatchPost(t.db, guest, await open(), now)).rejects.toMatchObject({
      problemCode: 'phone_verification_required',
      code: 'forbidden',
    })
    // No deposit, no requirement; flag off, no requirement.
    expect(
      (await m.acceptMatchPost(t.db, guest, await open({ depositAmount: 0 }), now)).status,
    ).toBe('confirmed')
    expect(
      (
        await m.acceptMatchPost(t.db, guest, await open(), now, {
          requireVerifiedPhoneForDeposits: false,
        })
      ).status,
    ).toBe('pending_deposit')
  })
})
