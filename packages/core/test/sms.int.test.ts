/**
 * SMS on PGlite (ADR 0030): daily budget counters (per user, global, local day, savepoint
 * rollback, many workers), message records (masked, never the text), delivery reports
 * (idempotent replays, first final word wins, unmatched), and the grants and RLS of the
 * three roles that touch SMS tables.
 */
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { Tx } from '../src/db/client'
import { smsDailyUsage, smsDeliveryReports, smsMessages } from '../src/db/sms-schema'
import { withNotifier } from '../src/notifications'
import { monotonicUuidv7 as uuidv7 } from '../src/notifications'
import {
  applySmsDeliveryReports,
  fakeSmsProvider,
  recordSms,
  smsOtpSender,
  unconfiguredOtpSender,
  reserveSmsSlot,
  withSmsReporter,
  type SmsCaps,
} from '../src/sms'
import { parseSmsTemplates } from '../src/sms/domain'
import { createTestDb, seedUser, type TestDb } from './helpers/db'

let t: TestDb
let alice: string
let bob: string
const NOON = new Date('2027-03-01T05:00:00Z') // 12:00 local, 2027-03-01
const LATE = new Date('2027-03-01T16:59:59Z') // 23:59:59 local, same day
const NEXT = new Date('2027-03-01T17:00:00Z') // 00:00 local, 2027-03-02
const caps = (perUserPerDay: number, globalPerDay: number): SmsCaps => ({
  perUserPerDay,
  globalPerDay,
})

const usage = async (day: string, scope: string) =>
  (
    await t.raw
      .select({ used: smsDailyUsage.used })
      .from(smsDailyUsage)
      .where(sql`${smsDailyUsage.localDay} = ${day} and ${smsDailyUsage.scope} = ${scope}`)
  )[0]?.used ?? 0

const asRole = <T>(role: string, fn: (tx: Tx) => PromiseLike<T>) =>
  t.db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${role}`))
    return fn(tx)
  })

const errorOf = async (p: PromiseLike<unknown>) => {
  try {
    await p
    return 'no error'
  } catch (e) {
    const c = (e as { cause?: { message?: string } }).cause
    return c?.message ?? (e as Error).message
  }
}

async function seedSms(
  providerMessageId: string | null,
  over: Partial<Parameters<typeof recordSms>[1]> = {},
) {
  const id = uuidv7()
  await withNotifier(t.db, (tx) =>
    recordSms(tx, {
      id,
      purpose: 'notification',
      messageKey: 'matchCancelled',
      provider: 'fake',
      providerMessageId,
      to: '+84912345678',
      segments: 1,
      at: NOON,
      recipientUserId: alice,
      ...over,
    }),
  )
  return id
}

const smsRow = async (id: string) =>
  (await t.raw.select().from(smsMessages).where(eq(smsMessages.id, id)))[0]!

beforeAll(async () => {
  t = await createTestDb()
  alice = await seedUser(t, 'Alice')
  bob = await seedUser(t, 'Bob')
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  await t.raw.delete(smsDailyUsage)
})

describe('daily budget counters', () => {
  test('per-user cap: the third SMS of the day is refused and gives the global unit back', async () => {
    const reserve = (at: Date, userId: string | null = alice) =>
      withNotifier(t.db, (tx) => reserveSmsSlot(tx, { at, userId, caps: caps(2, 100) }))
    expect(await reserve(NOON)).toBeNull()
    expect(await reserve(LATE)).toBeNull()
    expect(await reserve(LATE)).toBe('sms_user_cap')
    expect(await usage('2027-03-01', alice)).toBe(2)
    // The refused attempt's global unit was rolled back with its savepoint.
    expect(await usage('2027-03-01', 'global')).toBe(2)
    // Another user and a user-less SMS still go.
    expect(await reserve(LATE, bob)).toBeNull()
    expect(await reserve(LATE, null)).toBeNull()
    expect(await usage('2027-03-01', 'global')).toBe(4)
  })

  test('the day turns at local midnight (17:00 UTC)', async () => {
    const reserve = (at: Date) =>
      withNotifier(t.db, (tx) => reserveSmsSlot(tx, { at, userId: alice, caps: caps(1, 100) }))
    expect(await reserve(LATE)).toBeNull()
    expect(await reserve(LATE)).toBe('sms_user_cap')
    expect(await reserve(NEXT)).toBeNull()
    expect(await usage('2027-03-02', alice)).toBe(1)
  })

  test('global budget: refused first, the user counter untouched', async () => {
    const reserve = (userId: string) =>
      withNotifier(t.db, (tx) => reserveSmsSlot(tx, { at: NOON, userId, caps: caps(5, 1) }))
    expect(await reserve(alice)).toBeNull()
    expect(await reserve(bob)).toBe('sms_budget_exhausted')
    expect(await usage('2027-03-01', bob)).toBe(0)
  })

  test('zero caps refuse without writing', async () => {
    expect(
      await withNotifier(t.db, (tx) =>
        reserveSmsSlot(tx, { at: NOON, userId: alice, caps: caps(0, 5) }),
      ),
    ).toBe('sms_user_cap')
    expect(
      await withNotifier(t.db, (tx) =>
        reserveSmsSlot(tx, { at: NOON, userId: null, caps: caps(5, 0) }),
      ),
    ).toBe('sms_budget_exhausted')
    expect(await usage('2027-03-01', 'global')).toBe(0)
  })

  test('a rolled-back send gives its unit back', async () => {
    await expect(
      withNotifier(t.db, async (tx) => {
        expect(await reserveSmsSlot(tx, { at: NOON, userId: alice, caps: caps(5, 5) })).toBeNull()
        throw new Error('send failed')
      }),
    ).rejects.toThrow('send failed')
    expect(await usage('2027-03-01', 'global')).toBe(0)
    expect(await usage('2027-03-01', alice)).toBe(0)
  })

  test('many workers at once never overspend the budget', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        withNotifier(t.db, (tx) =>
          reserveSmsSlot(tx, { at: NOON, userId: i % 2 ? alice : bob, caps: caps(4, 5) }),
        ),
      ),
    )
    expect(results.filter((r) => r === null)).toHaveLength(5)
    expect(await usage('2027-03-01', 'global')).toBe(5)
    expect((await usage('2027-03-01', alice)) + (await usage('2027-03-01', bob))).toBe(5)
  })

  test('the venue writer (claim codes) may reserve too', async () => {
    expect(
      await asRole('scm_venue_writer', (tx) =>
        reserveSmsSlot(tx, { at: NOON, userId: null, caps: caps(1, 1) }),
      ),
    ).toBeNull()
  })
})

describe('message records', () => {
  test('stored masked, without text; segments clamped to the allowed range', async () => {
    const id = await seedSms('rec-1', { segments: 99 })
    const row = await smsRow(id)
    expect(row).toMatchObject({
      purpose: 'notification',
      provider: 'fake',
      providerMessageId: 'rec-1',
      status: 'accepted',
      statusAt: null,
      segments: 10,
      recipientUserId: alice,
    })
    expect(String(row.localDay)).toContain('2027-03-01')
    expect(row.destinationMasked).not.toContain('912345678')
    expect(Object.keys(row)).not.toContain('text')
  })

  test('a provider message id is unique per provider', async () => {
    await seedSms('dup-1')
    expect(await errorOf(seedSms('dup-1'))).toMatch(/duplicate key/)
    await seedSms('dup-1', { provider: 'esms' })
  })

  test('constraints: at most one of delivery and claim', async () => {
    expect(
      await errorOf(
        t.raw.insert(smsMessages).values({
          id: uuidv7(),
          purpose: 'otp',
          messageKey: 'k',
          provider: 'fake',
          destinationMasked: '+84***',
          segments: 1,
          localDay: '2027-03-01',
          deliveryId: uuidv7(),
          claimId: uuidv7(),
        }),
      ),
    ).toMatch(/violates (check|foreign key) constraint/)
  })
})

describe('delivery reports', () => {
  test('delivered once; a replay is a duplicate and changes nothing', async () => {
    const id = await seedSms('rep-1')
    const at = new Date('2027-03-01T05:01:00Z')
    const report = {
      providerMessageId: 'rep-1',
      status: 'delivered' as const,
      providerStatus: '5:1/0',
    }
    expect(await applySmsDeliveryReports(t.db, 'fake', [report], at)).toEqual({
      received: 1,
      duplicates: 0,
      unmatched: 0,
    })
    expect(await smsRow(id)).toMatchObject({
      status: 'delivered',
      statusCode: '5:1/0',
      statusAt: at,
    })
    expect(await applySmsDeliveryReports(t.db, 'fake', [report, report], new Date())).toEqual({
      received: 0,
      duplicates: 2,
      unmatched: 0,
    })
    expect((await smsRow(id)).statusAt).toEqual(at)
  })

  test('pending reports are kept but do not move the status', async () => {
    const id = await seedSms('rep-2')
    const ack = await applySmsDeliveryReports(t.db, 'fake', [
      { providerMessageId: 'rep-2', status: 'pending', providerStatus: '7' },
    ])
    expect(ack).toEqual({ received: 1, duplicates: 0, unmatched: 0 })
    expect((await smsRow(id)).status).toBe('accepted')
  })

  test('the first final word wins; a later contrary report is stored and matched', async () => {
    const id = await seedSms('rep-3')
    await applySmsDeliveryReports(t.db, 'fake', [
      { providerMessageId: 'rep-3', status: 'failed', providerStatus: '4' },
    ])
    const ack = await applySmsDeliveryReports(t.db, 'fake', [
      { providerMessageId: 'rep-3', status: 'delivered', providerStatus: '5:1/0' },
    ])
    expect(ack).toEqual({ received: 1, duplicates: 0, unmatched: 0 })
    expect(await smsRow(id)).toMatchObject({ status: 'failed', statusCode: '4' })
    const reports = await t.raw
      .select()
      .from(smsDeliveryReports)
      .where(eq(smsDeliveryReports.providerMessageId, 'rep-3'))
    expect(reports).toHaveLength(2)
    expect(reports.every((r) => r.smsMessageId === id)).toBe(true)
  })

  test('reports for unknown messages or another provider are stored as unmatched', async () => {
    await seedSms('rep-4')
    const ack = await applySmsDeliveryReports(t.db, 'esms', [
      { providerMessageId: 'rep-4', status: 'delivered', providerStatus: '5:1/0' },
      { providerMessageId: 'nobody', status: 'failed', providerStatus: 'x'.repeat(60) },
    ])
    expect(ack).toEqual({ received: 2, duplicates: 0, unmatched: 2 })
    const [long] = await t.raw
      .select()
      .from(smsDeliveryReports)
      .where(eq(smsDeliveryReports.providerMessageId, 'nobody'))
    expect(long!.providerStatus).toHaveLength(40)
    expect(long!.smsMessageId).toBeNull()
  })

  test('two report deliveries at once: one final status, every report stored once', async () => {
    const id = await seedSms('rep-5')
    const acks = await Promise.all([
      applySmsDeliveryReports(t.db, 'fake', [
        { providerMessageId: 'rep-5', status: 'delivered', providerStatus: '5:1/0' },
      ]),
      applySmsDeliveryReports(t.db, 'fake', [
        { providerMessageId: 'rep-5', status: 'delivered', providerStatus: '5:1/0' },
      ]),
    ])
    expect(acks.map((a) => a.received).sort()).toEqual([0, 1])
    expect((await smsRow(id)).status).toBe('delivered')
  })
})

describe('grants and RLS', () => {
  test('the web role sees and writes nothing', async () => {
    for (const table of ['sms_messages', 'sms_delivery_reports', 'sms_daily_usage']) {
      expect(
        await errorOf(
          asRole('scm_app', (tx) => tx.execute(sql.raw(`select count(*) from ${table}`))),
        ),
        table,
      ).toMatch(/permission denied/)
    }
  })

  test('senders insert accepted messages only and cannot read or delete them', async () => {
    const id = await seedSms('rls-1')
    expect(await errorOf(withNotifier(t.db, (tx) => tx.select().from(smsMessages)))).toMatch(
      /permission denied/,
    )
    expect(
      await errorOf(
        withNotifier(t.db, (tx) => tx.delete(smsMessages).where(eq(smsMessages.id, id))),
      ),
    ).toMatch(/permission denied/)
    expect(
      await errorOf(
        withNotifier(t.db, (tx) =>
          tx.insert(smsMessages).values({
            id: uuidv7(),
            purpose: 'notification',
            messageKey: 'k',
            provider: 'fake',
            destinationMasked: '+84***',
            segments: 1,
            localDay: '2027-03-01',
            status: 'delivered',
            statusAt: NOON,
          }),
        ),
      ),
    ).toMatch(/row-level security/)
    expect(
      await errorOf(asRole('scm_venue_writer', (tx) => tx.select().from(smsDeliveryReports))),
    ).toMatch(/permission denied/)
  })

  test('the reporter moves status only, never other columns, never deletes or inserts messages', async () => {
    const id = await seedSms('rls-2')
    expect(
      await errorOf(
        withSmsReporter(t.db, (tx) =>
          tx.update(smsMessages).set({ messageKey: 'x' }).where(eq(smsMessages.id, id)),
        ),
      ),
    ).toMatch(/permission denied/)
    expect(
      await errorOf(
        withSmsReporter(t.db, (tx) => tx.delete(smsMessages).where(eq(smsMessages.id, id))),
      ),
    ).toMatch(/permission denied/)
    expect(
      await errorOf(
        withSmsReporter(t.db, (tx) =>
          tx.execute(sql`select destination_masked from sms_messages limit 1`),
        ),
      ),
    ).toMatch(/permission denied/)
    expect(
      await errorOf(
        withSmsReporter(t.db, (tx) =>
          tx.insert(smsMessages).values({
            id: uuidv7(),
            purpose: 'notification',
            messageKey: 'k',
            provider: 'fake',
            destinationMasked: '+84***',
            segments: 1,
            localDay: '2027-03-01',
          }),
        ),
      ),
    ).toMatch(/permission denied/)
    expect(await errorOf(withSmsReporter(t.db, (tx) => tx.delete(smsDeliveryReports)))).toMatch(
      /permission denied/,
    )
    expect(await errorOf(withSmsReporter(t.db, (tx) => tx.select().from(smsDailyUsage)))).toMatch(
      /permission denied/,
    )
    // Back to accepted (or any non-final state) is refused by the policy.
    await withSmsReporter(t.db, (tx) =>
      tx
        .update(smsMessages)
        .set({ status: 'delivered', statusAt: NOON })
        .where(eq(smsMessages.id, id)),
    )
    const moved = await withSmsReporter(t.db, (tx) =>
      tx
        .update(smsMessages)
        .set({ status: 'failed', statusAt: NOON })
        .where(eq(smsMessages.id, id))
        .returning({ id: smsMessages.id }),
    ).catch((e: Error) => e)
    // A final message is outside the update policy: nothing moves.
    expect((await smsRow(id)).status).toBe('delivered')
    expect(moved instanceof Error || (Array.isArray(moved) && moved.length === 0)).toBe(true)
  })

  test('usage counters cannot go negative', async () => {
    expect(
      await errorOf(
        withNotifier(t.db, (tx) =>
          tx.insert(smsDailyUsage).values({ localDay: '2027-03-01', scope: 'global', used: -1 }),
        ),
      ),
    ).toMatch(/violates|row-level security/)
    expect(
      await errorOf(
        withNotifier(t.db, (tx) =>
          tx
            .insert(smsDailyUsage)
            .values({ localDay: '2027-03-01', scope: 'not-a-scope', used: 1 }),
        ),
      ),
    ).toMatch(/violates check constraint/)
  })
})

describe('claim codes by SMS (refusals; the happy path is in venue-verification.int)', () => {
  const input = {
    to: '0912345678',
    messageKey: 'VenueClaim.codeMessage.v1',
    params: { venueName: 'Pitch 7', code: '123456', minutes: 10 },
    claimId: '0193a000-0000-7000-8000-00000000c1a1',
    at: NOON,
  }
  const send = (sender = smsOtpSender({ provider: fakeSmsProvider() }), over: object = {}) =>
    asRole('scm_venue_writer', (tx) => sender.send(tx, { ...input, ...over }))

  test('no provider: refused, nothing reserved', async () => {
    expect(unconfiguredOtpSender.configured).toBe(false)
    expect(await send(unconfiguredOtpSender)).toEqual({
      ok: false,
      reason: 'unavailable',
      providerCode: 'not_configured',
    })
  })

  test('a landline or junk number is an invalid recipient; nothing is sent', async () => {
    const provider = fakeSmsProvider()
    const sender = smsOtpSender({ provider })
    expect(sender.id).toBe('sms:fake')
    expect(await send(sender, { to: '028 3822 1234' })).toEqual({
      ok: false,
      reason: 'invalid_recipient',
      providerCode: 'not_mobile',
    })
    expect(provider.sent).toEqual([])
  })

  test('a template problem is rejected before any budget is used', async () => {
    const provider = fakeSmsProvider()
    expect(await send(smsOtpSender({ provider }), { messageKey: 'unknown' })).toEqual({
      ok: false,
      reason: 'rejected',
      providerCode: 'template_not_configured',
    })
    const templates = parseSmsTemplates({ maxLength: 160, templates: {} })
    expect(await send(smsOtpSender({ provider, templates }))).toMatchObject({ reason: 'rejected' })
    expect(await usage('2027-03-01', 'global')).toBe(0)
  })

  test('the daily budget covers claim codes too', async () => {
    const provider = fakeSmsProvider().respond({
      ok: false,
      failure: 'timeout',
      providerCode: null,
    })
    const sender = smsOtpSender({ provider, caps: caps(5, 1) })
    // A failed send inside a committed transaction still used its unit (it may be billed).
    expect(await send(sender)).toMatchObject({ ok: false, providerCode: 'timeout' })
    expect(await send(sender)).toEqual({
      ok: false,
      reason: 'unavailable',
      providerCode: 'sms_budget_exhausted',
    })
  })

  test.each([
    ['invalid_number', 'invalid_recipient'],
    ['rejected', 'rejected'],
    ['template_not_registered', 'rejected'],
    ['insufficient_balance', 'unavailable'],
    ['timeout', 'unavailable'],
  ] as const)('provider failure %s is %s', async (failure, reason) => {
    const provider = fakeSmsProvider().respond({ ok: false, failure, providerCode: null })
    expect(await send(smsOtpSender({ provider, newId: () => uuidv7() }))).toEqual({
      ok: false,
      reason,
      providerCode: failure,
    })
  })
})
