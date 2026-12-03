/**
 * Enum-like text columns: the CHECK constraints in the migrated database list
 * exactly the values of the contract's Zod enums (and the domain's constants).
 * Adding a value to one side without a migration for the other fails here.
 */
import {
  DeliveryErrorCode,
  DeliveryStatus,
  DomainEventCode,
  ExternalChannelKind,
  NotificationCategory,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { REMINDER_KINDS } from '../src/notifications'
import { createTestDb, type TestDb } from './helpers/db'

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t?.close()
})

async function checkValues(name: string): Promise<string[]> {
  const res = await t.raw.execute(
    sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = ${name} and contype = 'c'`,
  )
  const [row] = (res as unknown as { rows: { def: string }[] }).rows
  expect(row, name).toBeDefined()
  return [...row!.def.matchAll(/'([^']*)'::text/g)].map((m) => m[1]!).sort()
}

const sorted = (xs: readonly string[]) => [...xs].sort()

test.each([
  ['domain_events_code_ck', DomainEventCode.options],
  ['notifications_category_ck', NotificationCategory.options],
  ['notification_preferences_category_ck', NotificationCategory.options],
  ['notification_preferences_channel_ck', ExternalChannelKind.options],
  ['notification_deliveries_category_ck', NotificationCategory.options],
  ['notification_deliveries_channel_ck', ExternalChannelKind.options],
  ['notification_deliveries_status_ck', DeliveryStatus.options],
  ['notification_deliveries_error_ck', DeliveryErrorCode.options],
  ['notification_delivery_attempts_error_ck', DeliveryErrorCode.options],
  ['notification_rate_windows_channel_ck', ExternalChannelKind.options],
  ['scheduled_reminders_kind_ck', REMINDER_KINDS],
] as const)('%s matches its enum', async (name, values) => {
  expect(await checkValues(name)).toEqual(sorted(values))
})
