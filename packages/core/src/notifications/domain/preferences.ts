import {
  ExternalChannelKind,
  isPreferencePair,
  NotificationCategory,
  type ChannelPreference,
  type NotificationPreferences,
  type UpdateNotificationPreferences,
} from '@scm/contract'
import { formatLocalTime, parseLocalTime, type QuietWindow } from './time'

/*
 * Preferences: a category x channel matrix (in-app is always on), quiet hours
 * and the digest switch. Users who never chose get the defaults; stored rows
 * are only the pairs a user changed.
 */

type Matrix = Record<NotificationCategory, Record<ExternalChannelKind, boolean>>

/**
 * What a user gets before choosing anything (ADR 0030, 0082): push for everything, in the browser and the app, SMS for the
 * critical messages of matches and reminders (the routing policy sends SMS for nothing
 * else), email off. Pairs outside the matrix (`isPreferencePair`) are always off.
 */
export const DEFAULT_CHANNELS: Matrix = {
  matches: { web_push: true, mobile_push: true, sms: true, email: false },
  payments: { web_push: true, mobile_push: true, sms: false, email: false },
  reminders: { web_push: true, mobile_push: true, sms: true, email: false },
  venues: { web_push: true, mobile_push: true, sms: false, email: false },
  club: { web_push: true, mobile_push: true, sms: false, email: false },
}

/** 22:00-07:00 local by default; users can change or remove it. */
export const DEFAULT_QUIET_HOURS: QuietWindow = { startMinute: 22 * 60, endMinute: 7 * 60 }
export const DEFAULT_DIGEST = true

/** A user's settings row; null when they never saved any. */
export type SettingsRow = {
  quietStartMinute: number | null
  quietEndMinute: number | null
  digest: boolean
  version: number
}

export type PreferenceRow = Pick<ChannelPreference, 'category' | 'channel' | 'enabled'>

export type ResolvedPreferences = {
  enabled: (category: NotificationCategory, channel: ExternalChannelKind) => boolean
  quiet: QuietWindow | null
  digest: boolean
  version: number
}

export function resolvePreferences(
  rows: readonly PreferenceRow[],
  settings: SettingsRow | null,
): ResolvedPreferences {
  const m = new Map(rows.map((r) => [`${r.category}/${r.channel}`, r.enabled]))
  const quiet = settings
    ? settings.quietStartMinute === null || settings.quietEndMinute === null
      ? null
      : { startMinute: settings.quietStartMinute, endMinute: settings.quietEndMinute }
    : DEFAULT_QUIET_HOURS
  return {
    enabled: (category, channel) =>
      isPreferencePair(category, channel) &&
      (m.get(`${category}/${channel}`) ?? DEFAULT_CHANNELS[category][channel]),
    quiet,
    digest: settings ? settings.digest : DEFAULT_DIGEST,
    version: settings?.version ?? 0,
  }
}

/** The API view: every pair of the matrix, in a stable order. */
export function preferencesView(r: ResolvedPreferences): NotificationPreferences {
  const channels: ChannelPreference[] = []
  for (const category of NotificationCategory.options) {
    for (const channel of ExternalChannelKind.options) {
      if (!isPreferencePair(category, channel)) continue
      channels.push({ category, channel, enabled: r.enabled(category, channel) })
    }
  }
  return {
    channels,
    quietHours: r.quiet
      ? { start: formatLocalTime(r.quiet.startMinute), end: formatLocalTime(r.quiet.endMinute) }
      : null,
    digest: r.digest,
    version: r.version,
  }
}

/** Settings after an update (fields left out keep their current value). */
export function applySettingsUpdate(
  current: ResolvedPreferences,
  update: Pick<UpdateNotificationPreferences, 'quietHours' | 'digest'>,
): Omit<SettingsRow, 'version'> {
  const quiet =
    update.quietHours === undefined
      ? current.quiet
      : update.quietHours === null
        ? null
        : {
            startMinute: parseLocalTime(update.quietHours.start),
            endMinute: parseLocalTime(update.quietHours.end),
          }
  return {
    quietStartMinute: quiet?.startMinute ?? null,
    quietEndMinute: quiet?.endMinute ?? null,
    digest: update.digest ?? current.digest,
  }
}

/** Last entry wins when a pair is listed twice. */
export function dedupePreferenceChanges(
  changes: readonly ChannelPreference[],
): ChannelPreference[] {
  const m = new Map<string, ChannelPreference>()
  for (const c of changes) m.set(`${c.category}/${c.channel}`, c)
  return [...m.values()]
}
