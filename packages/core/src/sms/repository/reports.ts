import type { SmsProviderId, SmsWebhookAck } from '@scm/contract'
import { and, eq, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { smsDeliveryReports, smsMessages } from '../../db/sms-schema'
import { uuidv7 } from '../../db/uuidv7'
import type { SmsDeliveryReport } from '../provider'

/**
 * The delivery report webhook's transaction: role scm_sms_reporter, which may add reports
 * and move an SMS's status, nothing else (drizzle/0022_sms_rls.sql).
 */
export async function withSmsReporter<T>(db: Database, fn: (tx: Tx) => PromiseLike<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_sms_reporter`)
    return fn(tx)
  })
}

/**
 * Applies delivery reports, idempotently: a report is stored once per (provider, message
 * id, provider status), so a provider retry is counted as a duplicate and changes nothing.
 * An SMS moves from `accepted` to `delivered` or `failed` once; later reports are kept but
 * never move a terminal status (the first final word wins). `pending` reports never move it.
 * The lookup takes no row lock: SELECT FOR UPDATE would apply the reporter's update policy
 * (accepted messages only) and hide a final message. The conditional UPDATE is atomic on
 * its own: of two reports racing, Postgres re-checks `status = 'accepted'` after the lock.
 */
export async function applySmsDeliveryReports(
  db: Database,
  provider: SmsProviderId,
  reports: readonly SmsDeliveryReport[],
  now: Date = new Date(),
): Promise<SmsWebhookAck> {
  const ack: SmsWebhookAck = { received: 0, duplicates: 0, unmatched: 0 }
  for (const r of reports) {
    await withSmsReporter(db, async (tx) => {
      const [sms] = await tx
        .select({ id: smsMessages.id })
        .from(smsMessages)
        .where(
          and(
            eq(smsMessages.provider, provider),
            eq(smsMessages.providerMessageId, r.providerMessageId),
          ),
        )
      const inserted = await tx
        .insert(smsDeliveryReports)
        .values({
          id: uuidv7(now.getTime()),
          provider,
          providerMessageId: r.providerMessageId,
          status: r.status,
          providerStatus: r.providerStatus.slice(0, 40),
          smsMessageId: sms?.id ?? null,
          receivedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: smsDeliveryReports.id })
      if (inserted.length === 0) {
        ack.duplicates++
        return
      }
      ack.received++
      if (!sms) {
        ack.unmatched++
        return
      }
      if (r.status === 'pending') return
      await tx
        .update(smsMessages)
        .set({ status: r.status, statusCode: r.providerStatus.slice(0, 40), statusAt: now })
        .where(and(eq(smsMessages.id, sms.id), eq(smsMessages.status, 'accepted')))
    })
  }
  return ack
}
