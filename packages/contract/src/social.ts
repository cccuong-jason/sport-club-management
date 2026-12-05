import { z } from 'zod'

/*
 * Social sources through a headless browser (ADR 0033): Facebook and TikTok, read from one
 * dedicated account per platform. Codes only; no personal data crosses this contract.
 */

export const SocialPlatform = z.enum(['facebook', 'tiktok'])
export type SocialPlatform = z.infer<typeof SocialPlatform>

/** active: crawled; halted: stopped by a platform signal until the owner resumes; paused: by the owner. */
export const SocialSourceStatus = z.enum(['active', 'halted', 'paused'])
export type SocialSourceStatus = z.infer<typeof SocialSourceStatus>

/** What the platform showed when the browser stopped (ADR 0033 hard limits). */
export const SocialHaltReason = z.enum(['checkpoint', 'captcha', 'login_wall', 'rate_limited'])
export type SocialHaltReason = z.infer<typeof SocialHaltReason>

/** Why a source is not active: a halt reason, or the owner's pause. */
export const SocialStateReason = z.enum([...SocialHaltReason.options, 'owner_paused'])
export type SocialStateReason = z.infer<typeof SocialStateReason>

export const SocialSourceEventKind = z.enum(['halted', 'paused', 'resumed'])
export type SocialSourceEventKind = z.infer<typeof SocialSourceEventKind>

export const SocialActor = z.enum(['system', 'operator'])
export type SocialActor = z.infer<typeof SocialActor>

/** Kinds of crawl targets in the social registry. */
export const SocialTargetKind = z.enum(['fb_page', 'fb_group', 'tiktok_profile', 'tiktok_search'])
export type SocialTargetKind = z.infer<typeof SocialTargetKind>

const Instant = z.iso.datetime({ offset: true })

export const SocialSourceView = z.object({
  platform: SocialPlatform,
  status: SocialSourceStatus,
  /** Null when active. */
  reason: SocialStateReason.nullable(),
  /** When the current status began. */
  since: Instant,
  /** Navigations taken today (Asia/Ho_Chi_Minh) against the worker's daily budget. */
  navigationsToday: z.number().int().nonnegative(),
  lastEvent: z
    .object({
      kind: SocialSourceEventKind,
      reason: SocialStateReason.nullable(),
      actor: SocialActor,
      at: Instant,
    })
    .nullable(),
})
export type SocialSourceView = z.input<typeof SocialSourceView>

export const SocialSourceList = z.object({ items: z.array(SocialSourceView), asOf: Instant })
export type SocialSourceList = z.input<typeof SocialSourceList>

export const SocialPlatformParams = z.object({ platform: SocialPlatform })
export type SocialPlatformParams = z.input<typeof SocialPlatformParams>
