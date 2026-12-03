import type { z } from 'zod'
import { UpdateNotificationPreferences, type NotificationPreferences } from '@scm/contract'
import { eq, sql } from 'drizzle-orm'
import { withUser, type Database, type Tx } from '../../db/client'
import { notificationPreferences, notificationSettings } from '../../db/notification-schema'
import type { UserContext } from '../../domain/context'
import {
  applySettingsUpdate,
  dedupePreferenceChanges,
  preferencesView,
  resolvePreferences,
  type PreferenceRow,
} from '../domain/preferences'
import { NotificationError } from '../errors'

async function load(tx: Tx, userId: string) {
  const rows = (await tx
    .select({
      category: notificationPreferences.category,
      channel: notificationPreferences.channel,
      enabled: notificationPreferences.enabled,
    })
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId))) as PreferenceRow[]
  const [settings] = await tx
    .select()
    .from(notificationSettings)
    .where(eq(notificationSettings.userId, userId))
  return resolvePreferences(rows, settings ?? null)
}

/** The caller's preferences; defaults for anything never set (version 0). */
export async function getNotificationPreferences(
  db: Database,
  ctx: UserContext,
): Promise<NotificationPreferences> {
  return withUser(db, ctx, async (tx) => preferencesView(await load(tx, ctx.userId)))
}

/**
 * Changes the caller's preferences. Only listed category/channel pairs change;
 * quiet hours and digest keep their value when left out. With `version`, a
 * concurrent change in between is refused (409 preferences_version_conflict);
 * the settings row lock serializes writers.
 */
export async function updateNotificationPreferences(
  db: Database,
  ctx: UserContext,
  raw: z.input<typeof UpdateNotificationPreferences>,
): Promise<NotificationPreferences> {
  const input = UpdateNotificationPreferences.parse(raw)
  return withUser(db, ctx, async (tx) => {
    // Create the row on first write (with the defaults the caller saw) so there is a row to lock.
    const defaults = await load(tx, ctx.userId)
    await tx
      .insert(notificationSettings)
      .values({ userId: ctx.userId, ...applySettingsUpdate(defaults, {}), version: 0 })
      .onConflictDoNothing()
    const [locked] = await tx
      .select({ version: notificationSettings.version })
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, ctx.userId))
      .for('update')
    if (input.version !== undefined && input.version !== locked!.version) {
      throw new NotificationError('preferences_version_conflict')
    }
    const current = await load(tx, ctx.userId)
    for (const c of dedupePreferenceChanges(input.channels)) {
      await tx
        .insert(notificationPreferences)
        .values({
          userId: ctx.userId,
          category: c.category,
          channel: c.channel,
          enabled: c.enabled,
        })
        .onConflictDoUpdate({
          target: [
            notificationPreferences.userId,
            notificationPreferences.category,
            notificationPreferences.channel,
          ],
          set: { enabled: c.enabled, updatedAt: sql`now()` },
        })
    }
    const next = applySettingsUpdate(current, input)
    await tx
      .update(notificationSettings)
      .set({
        ...next,
        version: sql`${notificationSettings.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(notificationSettings.userId, ctx.userId))
    return preferencesView(await load(tx, ctx.userId))
  })
}
