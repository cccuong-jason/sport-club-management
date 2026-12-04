/**
 * Retention on PGlite (ADR 0031): what goes (old, finished history) and what stays
 * (anything with pending work, anything recent, the inbox), batching, the optional
 * archive (rows reach it before they are deleted; a failed write keeps them), replays,
 * and the scm_retention role being the only one allowed to delete history.
 */
import { gunzipSync } from 'node:zlib'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { notifications } from '../src/db/schema'
import { domainEvents, outboxPending } from '../src/db/outbox-schema'
import { notificationDeliveries, notificationDeliveryAttempts } from '../src/db/notification-schema'
import { jobRuns } from '../src/db/schema-ops'
import {
  DEFAULT_RETENTION,
  memoryRetentionArchive,
  runRetention,
  storageRetentionArchive,
  withOpsRole,
} from '../src/ops'
import type { Storage } from '../src/storage'
import { createTestDb, seedClub, seedUser, type TestDb } from './helpers/db'

let t: TestDb
const DAY = 86_400_000
const NOW = new Date('2028-06-01T17:00:00Z') // midnight in Asia/Ho_Chi_Minh
const ago = (days: number, ms = 0) => new Date(NOW.getTime() - days * DAY - ms)
let clubId: string
let userId: string

/** A UUIDv7 for exactly `at` (the shared generator is monotonic within a process). */
let seq = 0
function v7(at: Date): string {
  const hex = at.getTime().toString(16).padStart(12, '0')
  const tail = (seq++).toString(16).padStart(12, '0')
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${tail}`
}

async function event(at: Date, pending: false | 'pending' | 'parked' = false) {
  const id = v7(at)
  await t.raw.insert(domainEvents).values({
    id,
    code: 'venue.status_changed',
    params: { venueId: id, venueName: 'Pitch', from: 'unverified', to: 'verified' },
    subjectType: 'venue',
    subjectId: id,
    dedupeKey: `test:${id}`,
    occurredAt: at,
  })
  // The trigger queued one outbox row; keep it only when asked.
  if (!pending) await t.raw.execute(sql`delete from outbox_pending where event_id = ${id}`)
  else if (pending === 'parked') {
    await t.raw.execute(
      sql`update outbox_pending set failed_at = ${at.toISOString()}::timestamptz, attempts = 8 where event_id = ${id}`,
    )
  }
  return id
}

async function delivery(
  createdAt: Date,
  status: string,
  updatedAt = createdAt,
  attempts: Date[] = [],
) {
  const notificationId = v7(createdAt)
  await t.raw.insert(notifications).values({
    id: notificationId,
    clubId,
    recipientId: userId,
    messageKey: 'digest',
    createdAt,
  })
  const id = v7(createdAt)
  await t.raw.insert(notificationDeliveries).values({
    id,
    clubId,
    notificationId,
    recipientId: userId,
    channel: 'email',
    category: 'club',
    status,
    notBefore: createdAt,
    nextAttemptAt: createdAt,
    leaseUntil: status === 'sending' ? NOW : null,
    digestedInto: status === 'digested' ? v7(createdAt) : null,
    createdAt,
    updatedAt,
  })
  let n = 1
  for (const a of attempts) {
    await t.raw.insert(notificationDeliveryAttempts).values({
      id: v7(a),
      deliveryId: id,
      attempt: n++,
      channel: 'email',
      outcome: 'retry',
      errorCode: 'provider_unavailable',
      startedAt: a,
      durationMs: 5,
    })
  }
  return { id, notificationId }
}

async function jobRun(at: Date, job = 'match_sweep') {
  const id = v7(at)
  await t.raw.insert(jobRuns).values({
    id,
    job,
    status: 'succeeded',
    holder: 'w1',
    startedAt: at,
    finishedAt: at,
    durationMs: 0,
  })
  return id
}

const ids = async (
  table:
    | 'domain_events'
    | 'notification_deliveries'
    | 'notification_delivery_attempts'
    | 'job_runs'
    | 'notifications',
) =>
  (
    (await t.raw.execute(sql.raw(`select id from ${table} order by id`))).rows as { id: string }[]
  ).map((r) => r.id)

beforeAll(async () => {
  t = await createTestDb()
  userId = await seedUser(t, 'Reader')
  clubId = await seedClub(t, 'Retention FC', userId)
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  for (const table of [
    'notification_delivery_attempts',
    'notification_deliveries',
    'notifications',
    'outbox_pending',
    'domain_events',
    'job_runs',
  ]) {
    await t.raw.execute(sql.raw(`delete from ${table}`))
  }
})

describe('runRetention', () => {
  test('deletes old finished history, keeps pending work, parked failures, recent rows and the inbox', async () => {
    const oldDone = await event(ago(396))
    const atCutoff = await event(ago(395)) // exactly 395 days: not older than the cutoff
    const justPast = await event(ago(395, 1))
    const oldPending = await event(ago(500), 'pending')
    const oldParked = await event(ago(500), 'parked')
    const recent = await event(ago(10))

    const sentOld = await delivery(ago(100), 'sent', ago(99), [ago(100), ago(99)])
    const failedOld = await delivery(ago(100), 'failed')
    const cancelledOld = await delivery(ago(100), 'cancelled')
    const digestedOld = await delivery(ago(100), 'digested')
    const pendingOld = await delivery(ago(100), 'pending')
    const sendingOld = await delivery(ago(100), 'sending')
    const sentRecentlyFinished = await delivery(ago(100), 'sent', ago(5))
    const sentRecent = await delivery(ago(5), 'sent', ago(5), [ago(5)])
    const oldAttemptOnPending = await delivery(ago(200), 'pending', ago(200), [ago(150)])

    const runOld = await jobRun(ago(31))
    const runOldOther = await jobRun(ago(40), 'retention')
    const runRecent = await jobRun(ago(29))

    const r = await runRetention(t.db, { now: NOW })
    expect(r).toEqual({
      domain_events: 2,
      notification_delivery_attempts: 3,
      notification_deliveries: 4,
      job_runs: 2,
      archivedBatches: 0,
    })
    expect(await ids('domain_events')).toEqual([atCutoff, oldPending, oldParked, recent].sort())
    expect(await ids('domain_events')).not.toContain(oldDone)
    expect(await ids('domain_events')).not.toContain(justPast)
    // Parked outbox rows are still there for an operator.
    expect(await t.raw.select().from(outboxPending)).toHaveLength(2)

    const kept = await ids('notification_deliveries')
    expect(kept.sort()).toEqual(
      [
        pendingOld.id,
        sendingOld.id,
        sentRecentlyFinished.id,
        sentRecent.id,
        oldAttemptOnPending.id,
      ].sort(),
    )
    for (const gone of [sentOld, failedOld, cancelledOld, digestedOld])
      expect(kept).not.toContain(gone.id)
    // Attempts: two cascaded with their delivery, one old attempt of a live delivery by age.
    expect(await ids('notification_delivery_attempts')).toHaveLength(1)
    // The inbox is never touched.
    expect(await ids('notifications')).toHaveLength(9)
    expect(await ids('job_runs')).toEqual([runRecent])
    expect([runOld, runOldOther]).not.toContain(runRecent)

    // A second run finds nothing.
    expect(await runRetention(t.db, { now: NOW })).toEqual({
      domain_events: 0,
      notification_delivery_attempts: 0,
      notification_deliveries: 0,
      job_runs: 0,
      archivedBatches: 0,
    })
  })

  test('walks in batches oldest first and stops at maxBatches', async () => {
    const made = []
    for (let i = 0; i < 7; i++) made.push(await jobRun(ago(60 - i)))
    const r = await runRetention(t.db, {
      now: NOW,
      config: { ...DEFAULT_RETENTION, batchSize: 2, maxBatches: 2 },
    })
    expect(r.job_runs).toBe(4)
    expect(await ids('job_runs')).toEqual(made.slice(4))
    // The next run takes the remaining three (a short batch ends the walk).
    const again = await runRetention(t.db, {
      now: NOW,
      config: { ...DEFAULT_RETENTION, batchSize: 2, maxBatches: 2 },
    })
    expect(again.job_runs).toBe(3)
    expect(await ids('job_runs')).toEqual([])
  })

  test('the archive gets each batch before its delete; a failed put keeps the batch', async () => {
    const a = await event(ago(400))
    const b = await event(ago(399))
    const archive = memoryRetentionArchive()
    archive.failNext()
    await expect(runRetention(t.db, { now: NOW, archive })).rejects.toThrow('archive unavailable')
    expect(await ids('domain_events')).toEqual([a, b])

    const r = await runRetention(t.db, { now: NOW, archive })
    expect(r).toMatchObject({ domain_events: 2, archivedBatches: 1 })
    const [key, obj] = [...archive.objects.entries()][0]!
    expect(key).toBe(`retention/domain_events/${a}_${b}.jsonl.gz`)
    expect(obj.table).toBe('domain_events')
    expect(obj.rows.map((x) => x.id)).toEqual([a, b])
    expect(obj.rows[0]).toMatchObject({ code: 'venue.status_changed', subject_type: 'venue' })
  })

  test('the storage archive writes gzipped JSON lines', async () => {
    const put: { key: string; bytes: Uint8Array; type: string }[] = []
    const storage: Storage = {
      async put(key, bytes, type) {
        put.push({ key, bytes, type })
      },
      async get() {
        return null
      },
      async delete() {},
      url: (k) => k,
    }
    const run = await jobRun(ago(45))
    await runRetention(t.db, { now: NOW, archive: storageRetentionArchive(storage) })
    expect(put).toHaveLength(1)
    expect(put[0]!.type).toBe('application/gzip')
    const lines = gunzipSync(put[0]!.bytes).toString('utf8').trim().split('\n')
    expect(lines.map((l) => (JSON.parse(l) as { id: string }).id)).toEqual([run])
  })

  test('an event that gets new consumer work between select and delete stays', async () => {
    const id = await event(ago(400))
    const archive = {
      async put() {
        // Simulates a re-queue (an operator replays the event) while the batch is archived.
        await t.raw.execute(
          sql`insert into outbox_pending (consumer, event_id) values ('notifications', ${id})`,
        )
      },
    }
    const r = await runRetention(t.db, { now: NOW, archive })
    expect(r.domain_events).toBe(0)
    expect(await ids('domain_events')).toEqual([id])
  })

  test('without options it uses the default periods and the current time', async () => {
    // NOW is in 2028: a run "today" finds nothing past its period.
    await jobRun(ago(45))
    expect(await runRetention(t.db)).toMatchObject({ job_runs: 0, archivedBatches: 0 })
    expect(await ids('job_runs')).toHaveLength(1)
  })

  test('an invalid config is refused before anything is deleted', async () => {
    await jobRun(ago(45))
    await expect(
      runRetention(t.db, { now: NOW, config: { ...DEFAULT_RETENTION, jobRunsDays: 0 } }),
    ).rejects.toThrow(RangeError)
    expect(await ids('job_runs')).toHaveLength(1)
  })
})

describe('who may delete history', () => {
  test('only scm_retention; and it cannot delete live deliveries', async () => {
    await event(ago(400))
    await jobRun(ago(45))
    const live = await delivery(ago(100), 'pending')
    for (const role of ['scm_app', 'scm_scheduler', 'scm_ops_reader'] as const) {
      await expect(
        withOpsRole(t.db, role, (tx) => tx.execute(sql`delete from domain_events`)),
      ).rejects.toThrow()
    }
    await expect(
      t.raw.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_notifier`)
        await tx.execute(sql`delete from domain_events`)
      }),
    ).rejects.toThrow()
    await expect(
      t.raw.transaction(async (tx) => {
        await tx.execute(sql`set local role scm_notifier`)
        await tx.execute(sql`delete from notification_delivery_attempts`)
      }),
    ).rejects.toThrow()
    // scm_retention: the policy hides live deliveries from its deletes.
    const res = await withOpsRole(t.db, 'scm_retention', (tx) =>
      tx.execute(sql`delete from notification_deliveries where id = ${live.id} returning id`),
    )
    expect((res as unknown as { rows: unknown[] }).rows).toEqual([])
    expect(await ids('notification_deliveries')).toEqual([live.id])
    // It cannot write anything else.
    await expect(
      withOpsRole(t.db, 'scm_retention', (tx) => tx.execute(sql`update job_runs set holder = 'x'`)),
    ).rejects.toThrow()
    await expect(
      withOpsRole(t.db, 'scm_retention', (tx) => tx.execute(sql`delete from outbox_pending`)),
    ).rejects.toThrow()
    await expect(
      withOpsRole(t.db, 'scm_retention', (tx) => tx.execute(sql`delete from notifications`)),
    ).rejects.toThrow()
  })
})
