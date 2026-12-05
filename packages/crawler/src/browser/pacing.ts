import type { SocialPlatform, SocialTargetKind } from '@scm/contract'

/*
 * Human pace for the social browser (ADR 0033): a small daily budget per account, a random
 * gap between page loads, a few scrolls with random pauses, daytime hours in
 * Asia/Ho_Chi_Minh, and how often each kind of target is revisited. Pure functions only;
 * randomness and the clock are passed in.
 */

export type Range = readonly [min: number, max: number]

export type PacingConfig = {
  /** Page loads per local day for the platform's one account. */
  dailyNavigations: number
  /** Page loads per scheduler tick. */
  navigationsPerTick: number
  /** Random gap between two page loads (ms). */
  gapMs: Range
  /** Scrolls after a page load (at most). */
  scrollsPerPage: number
  /** Random pause between two scrolls (ms). */
  scrollPauseMs: Range
  /** Local hours (HH:MM) during which pages may load; end exclusive. */
  activeHours: { start: string; end: string }
  navigationTimeoutMs: number
  /** Longest acceptable wait for the next slot before giving up for this tick (ms). */
  maxWaitMs: number
}

export const DEFAULT_PACING: Record<SocialPlatform, PacingConfig> = {
  facebook: {
    dailyNavigations: 40,
    navigationsPerTick: 4,
    gapMs: [45_000, 150_000],
    scrollsPerPage: 4,
    scrollPauseMs: [1_500, 4_000],
    activeHours: { start: '08:00', end: '21:30' },
    navigationTimeoutMs: 45_000,
    maxWaitMs: 300_000,
  },
  tiktok: {
    dailyNavigations: 30,
    navigationsPerTick: 4,
    gapMs: [30_000, 120_000],
    scrollsPerPage: 3,
    scrollPauseMs: [1_500, 4_000],
    activeHours: { start: '08:00', end: '21:30' },
    navigationTimeoutMs: 45_000,
    maxWaitMs: 300_000,
  },
}

const HOUR_MS = 3_600_000

/** How long until a target is visited again after a successful visit. */
export const DEFAULT_REVISIT_HOURS: Record<SocialTargetKind, number> = {
  fb_page: 72,
  fb_group: 24,
  tiktok_profile: 168,
  tiktok_search: 168,
}

const VN_OFFSET_MS = 7 * HOUR_MS

/** Calendar day in Asia/Ho_Chi_Minh (UTC+7, no daylight saving), YYYY-MM-DD. */
export function localDay(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)
}

/** Minutes since local midnight in Asia/Ho_Chi_Minh. */
export function localMinutes(now: Date): number {
  const d = new Date(now.getTime() + VN_OFFSET_MS)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/

export function parseClock(hhmm: string): number {
  const m = HHMM.exec(hhmm)
  if (!m) throw new Error(`Invalid clock time: ${hhmm}`)
  return Number(m[1]) * 60 + Number(m[2])
}

/** Inside [start, end) local time; a window whose end is before its start spans midnight. */
export function inActiveHours(now: Date, hours: { start: string; end: string }): boolean {
  const m = localMinutes(now)
  const start = parseClock(hours.start)
  const end = parseClock(hours.end)
  if (start === end) return true
  return start < end ? m >= start && m < end : m >= start || m < end
}

/** A uniform integer in [min, max] from `random` in [0, 1). */
export function randomIn(range: Range, random: () => number): number {
  const [min, max] = range
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  const r = Math.min(Math.max(random(), 0), 1 - Number.EPSILON)
  return lo + Math.floor(r * (hi - lo + 1))
}

/**
 * Next visit after a failed one that did not halt the platform: 2 h, 4 h, 8 h... capped at
 * the target's revisit interval (and never sooner than 1 h).
 */
export function failureBackoffMs(consecutiveFailures: number, revisitMs: number): number {
  const n = Math.max(1, Math.floor(consecutiveFailures))
  const backoff = 2 * HOUR_MS * 2 ** Math.min(n - 1, 16)
  return Math.max(HOUR_MS, Math.min(backoff, revisitMs))
}

/** Validates a pacing config (env overrides); throws with the field name. */
export function checkPacing(p: PacingConfig): PacingConfig {
  const positive = (n: number) => Number.isInteger(n) && n >= 0
  const fields: [string, boolean][] = [
    ['dailyNavigations', positive(p.dailyNavigations)],
    ['navigationsPerTick', positive(p.navigationsPerTick)],
    ['gapMs', positive(p.gapMs[0]) && positive(p.gapMs[1]) && p.gapMs[0] <= p.gapMs[1]],
    ['scrollsPerPage', positive(p.scrollsPerPage) && p.scrollsPerPage <= 20],
    [
      'scrollPauseMs',
      positive(p.scrollPauseMs[0]) &&
        positive(p.scrollPauseMs[1]) &&
        p.scrollPauseMs[0] <= p.scrollPauseMs[1],
    ],
    ['activeHours', HHMM.test(p.activeHours.start) && HHMM.test(p.activeHours.end)],
    ['navigationTimeoutMs', positive(p.navigationTimeoutMs) && p.navigationTimeoutMs > 0],
    ['maxWaitMs', positive(p.maxWaitMs)],
  ]
  const bad = fields.find(([, ok]) => !ok)
  if (bad) throw new Error(`Invalid pacing: ${bad[0]}`)
  return p
}
