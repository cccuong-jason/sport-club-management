/**
 * Enum-like text columns: the CHECK constraints in the migrated database list
 * exactly the values of the contract's Zod enums (and the domain's constants).
 * Adding a value to one side without a migration for the other fails here.
 */
import {
  DeliveryErrorCode,
  DeliveryStatus,
  DeviceLocale,
  DevicePlatform,
  DomainEventCode,
  ExternalChannelKind,
  NotificationCategory,
  SMS_CATEGORIES,
  SmsProviderId,
  SmsPurpose,
  SmsReportStatus,
  SmsStatus,
  StoredDeliveryChannel,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { FALLBACK_WHEN } from '../src/db/notification-schema'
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
  // Delivery history keeps the retired `zalo` channel (ADR 0030).
  ['notification_deliveries_channel_ck', StoredDeliveryChannel.options],
  ['notification_deliveries_status_ck', DeliveryStatus.options],
  ['notification_deliveries_error_ck', DeliveryErrorCode.options],
  ['notification_delivery_attempts_error_ck', DeliveryErrorCode.options],
  ['notification_rate_windows_channel_ck', ExternalChannelKind.options],
  ['mobile_devices_platform_ck', DevicePlatform.options],
  ['mobile_devices_locale_ck', DeviceLocale.options],
  ['scheduled_reminders_kind_ck', REMINDER_KINDS],
  ['sms_messages_purpose_ck', SmsPurpose.options],
  ['sms_messages_provider_ck', SmsProviderId.options],
  ['sms_messages_status_ck', SmsStatus.options],
  ['sms_delivery_reports_provider_ck', SmsProviderId.options],
  ['sms_delivery_reports_status_ck', SmsReportStatus.options],
  // The `sms` literal plus the SMS categories.
  ['notification_preferences_sms_ck', ['sms', ...SMS_CATEGORIES]],
  ['notification_deliveries_fallback_ck', ['sms', ...FALLBACK_WHEN]],
] as const)('%s matches its enum', async (name, values) => {
  expect(await checkValues(name)).toEqual(sorted(values))
})
