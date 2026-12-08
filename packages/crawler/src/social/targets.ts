import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { SocialTargetKind, type SocialPlatform, type SocialTargetKind as Kind } from '@scm/contract'
import defaults from '../../config/social-targets.json'
import type { Area } from '../area'
import { DEFAULT_REVISIT_HOURS } from '../browser/pacing'

/*
 * The social target registry (ADR 0033): public Pages, groups the account can already read,
 * venue TikTok profiles and TikTok searches, each tied to an area. The validated config file
 * (SOCIAL_TARGETS_FILE) is the seed: the worker copies it into the source registry
 * (crawl_social_targets, ADR 0036), where an operator can switch targets off, and reads the
 * active targets from there on every tick.
 */

const PLATFORM_OF: Record<Kind, SocialPlatform> = {
  fb_page: 'facebook',
  fb_group: 'facebook',
  tiktok_profile: 'tiktok',
  tiktok_search: 'tiktok',
}

const REF: Record<Kind, RegExp> = {
  // Page vanity name or numeric id.
  fb_page: /^[A-Za-z0-9][A-Za-z0-9.-]{1,99}$/,
  // Numeric group id or vanity name.
  fb_group: /^[A-Za-z0-9][A-Za-z0-9.-]{1,99}$/,
  tiktok_profile: /^@?[A-Za-z0-9._]{2,24}$/,
  // Free search input (may be Vietnamese): one line.
  tiktok_search: /^[^\n\r]{2,100}$/,
}

export const SocialTarget = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    kind: SocialTargetKind,
    ref: z.string().trim(),
    areaId: z.string().min(1).max(64),
    /** Hours between successful visits; default per kind. */
    revisitHours: z
      .number()
      .int()
      .min(6)
      .max(24 * 90)
      .optional(),
    enabled: z.boolean().default(true),
  })
  .superRefine((t, ctx) => {
    if (!REF[t.kind].test(t.ref)) ctx.addIssue({ code: 'custom', path: ['ref'], message: 'ref' })
  })
  .transform((t) => ({
    ...t,
    platform: PLATFORM_OF[t.kind],
    ref: t.kind === 'tiktok_profile' ? t.ref.replace(/^@/, '') : t.ref,
  }))
export type SocialTarget = z.infer<typeof SocialTarget>

const TargetsFile = z.object({ targets: z.array(SocialTarget) }).passthrough()

export class SocialConfigError extends Error {
  constructor(
    readonly code: 'social_targets_invalid' | 'social_targets_unreadable',
    detail = '',
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'SocialConfigError'
  }
}

/** Validates targets: schema, unique ids, known areas. Errors name the first bad entry. */
export function parseSocialTargets(raw: unknown, areas: readonly Area[]): SocialTarget[] {
  const r = TargetsFile.safeParse(raw)
  if (!r.success) {
    const at = r.error.issues[0]?.path.join('.') ?? ''
    throw new SocialConfigError('social_targets_invalid', at)
  }
  const ids = new Set<string>()
  const known = new Set(areas.map((a) => a.id))
  r.data.targets.forEach((t, i) => {
    if (ids.has(t.id)) throw new SocialConfigError('social_targets_invalid', `targets.${i}.id`)
    if (!known.has(t.areaId)) {
      throw new SocialConfigError('social_targets_invalid', `targets.${i}.areaId`)
    }
    ids.add(t.id)
  })
  return r.data.targets
}

/** The targets file at `path`, or the shipped (empty) default. */
export function loadSocialTargets(path: string | undefined, areas: readonly Area[]) {
  if (!path) return parseSocialTargets(defaults, areas)
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    throw new SocialConfigError('social_targets_unreadable')
  }
  return parseSocialTargets(raw, areas)
}

export type TargetView = { view: 'posts' | 'about' | 'feed' | 'profile' | 'search'; url: string }

/** The pages one visit of a target loads, in order. */
export function targetViews(t: SocialTarget): TargetView[] {
  switch (t.kind) {
    case 'fb_page': {
      const base = pageUrl(t)
      return [
        { view: 'about', url: `${base}/about` },
        { view: 'posts', url: base },
      ]
    }
    case 'fb_group':
      return [{ view: 'feed', url: `${groupUrl(t)}?sorting_setting=CHRONOLOGICAL` }]
    case 'tiktok_profile':
      return [{ view: 'profile', url: profileUrl(t.ref) }]
    case 'tiktok_search':
      return [
        { view: 'search', url: `https://www.tiktok.com/search?q=${encodeURIComponent(t.ref)}` },
      ]
  }
}

export const pageUrl = (t: { ref: string }) => `https://www.facebook.com/${t.ref}`
export const groupUrl = (t: { ref: string }) => `https://www.facebook.com/groups/${t.ref}`
export const profileUrl = (handle: string) => `https://www.tiktok.com/@${handle}`

/** Revisit interval after a successful visit (ms). */
export const revisitMs = (t: SocialTarget) =>
  (t.revisitHours ?? DEFAULT_REVISIT_HOURS[t.kind]) * 3_600_000
