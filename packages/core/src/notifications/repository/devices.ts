import { DeviceInput, type DeviceView } from '@scm/contract'
import { and, desc, eq, inArray, lt, notInArray, sql } from 'drizzle-orm'
import { withUser, type Database } from '../../db/client'
import { mobileDevices } from '../../db/notification-schema'
import type { UserContext } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'
import { deviceIdleCutoff, MAX_DEVICES_PER_USER } from '../domain/devices'
import { uuidv7 } from '../domain/ids'
import { withNotifier } from './tx'

/**
 * Registers the app on a phone for the caller, or notes that it was seen again (`created: false`,
 * same id). A token somebody else registered moves to the caller under a new id, so the person
 * before gets nothing more on this phone and can no longer remove it. Over the cap, the devices
 * unused longest are forgotten.
 */
export async function registerDevice(
  db: Database,
  ctx: UserContext,
  raw: DeviceInput,
  now: Date = new Date(),
): Promise<DeviceView & { created: boolean }> {
  const input = DeviceInput.parse(raw)
  const id = uuidv7()
  const mine = sql`${mobileDevices.userId} = excluded.user_id`
  const keep = (column: 'id' | 'created_at' | 'last_success_at') =>
    sql`case when ${mine} then ${mobileDevices}.${sql.identifier(column)} else excluded.${sql.identifier(column)} end`
  const row = await withUser(db, ctx, async (tx) => {
    // Presenting the token is the proof that lets the row of another person change hands (RLS).
    await tx.execute(sql`select set_config('app.device_token', ${input.token}, true)`)
    const [saved] = await tx
      .insert(mobileDevices)
      .values({ id, userId: ctx.userId, ...input, createdAt: now, lastSeenAt: now })
      .onConflictDoUpdate({
        target: mobileDevices.token,
        set: {
          id: keep('id'),
          createdAt: keep('created_at'),
          lastSuccessAt: keep('last_success_at'),
          userId: ctx.userId,
          platform: input.platform,
          locale: input.locale,
          lastSeenAt: now,
        },
      })
      .returning({ id: mobileDevices.id, createdAt: mobileDevices.createdAt })
    const kept = tx
      .select({ id: mobileDevices.id })
      .from(mobileDevices)
      .where(eq(mobileDevices.userId, ctx.userId))
      .orderBy(
        desc(eq(mobileDevices.id, saved!.id)),
        desc(mobileDevices.lastSeenAt),
        desc(mobileDevices.id),
      )
      .limit(MAX_DEVICES_PER_USER)
    await tx
      .delete(mobileDevices)
      .where(and(eq(mobileDevices.userId, ctx.userId), notInArray(mobileDevices.id, kept)))
    return saved!
  }).catch((e: unknown) => {
    // The database error carries the query's values, and the token may not reach a log: only its code.
    const { code } = ((e as Error).cause ?? e) as { code?: unknown }
    throw new Error(`The device could not be registered (${String(code ?? 'no code')})`)
  })
  return {
    id: row.id,
    platform: input.platform,
    locale: input.locale,
    createdAt: row.createdAt.toISOString(),
    created: row.id === id,
  }
}

/** Removes one of the caller's devices; anyone else's is "not found". */
export async function unregisterDevice(
  db: Database,
  ctx: UserContext,
  deviceId: string,
): Promise<void> {
  const id = assertId(deviceId, 'Device')
  await withUser(db, ctx, async (tx) => {
    const r = await tx
      .delete(mobileDevices)
      .where(and(eq(mobileDevices.id, id), eq(mobileDevices.userId, ctx.userId)))
      .returning({ id: mobileDevices.id })
    if (r.length === 0) throw notFound('Device')
  })
}

/** Deletes devices whose app has not been opened for 60 days. Returns how many. */
export async function expireDevices(db: Database, now: Date = new Date()): Promise<number> {
  return withNotifier(db, async (tx) => {
    const due = tx
      .select({ id: mobileDevices.id })
      .from(mobileDevices)
      .where(lt(mobileDevices.lastSeenAt, deviceIdleCutoff(now)))
      .limit(1000)
    const r = await tx
      .delete(mobileDevices)
      .where(
        and(inArray(mobileDevices.id, due), lt(mobileDevices.lastSeenAt, deviceIdleCutoff(now))),
      )
      .returning({ id: mobileDevices.id })
    return r.length
  })
}
