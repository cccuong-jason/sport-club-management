import { z } from 'zod'
import { SocialPlatform, SocialTargetKind } from '@scm/contract'
import { ExtractedPage } from '../extract/types'

/*
 * The sanitised snapshot of one social page (ADR 0033): items (posts, the about tab, a TikTok
 * bio or video) with their scrubbed text and what the extractor read from each. It never holds
 * posters' names, profile links, avatars or comments. `map()` turns it into candidates.
 */

export const SocialItemKind = z.enum([
  'page_about',
  'page_post',
  'group_post',
  'tiktok_profile',
  'tiktok_video',
])
export type SocialItemKind = z.infer<typeof SocialItemKind>

export const SocialItem = z.object({
  /** Canonical URL built from ids (never a person's profile): the candidate's sourceRef. */
  ref: z.url({ protocol: /^https$/ }),
  kind: SocialItemKind,
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  /** Scrubbed visible text. */
  text: z.string().max(10_000),
  /** The venue's own Page / account (true) or a post by anyone (false). */
  venueOwned: z.boolean(),
  /** The venue's Page or profile URL when venue-owned (the candidate's website). */
  venueUrl: z.url({ protocol: /^https$/ }).nullable(),
  /** Venue name: the Page name, the account nickname, or a name found in the text. */
  title: z.string().max(200).nullable(),
})
export type SocialItem = z.infer<typeof SocialItem>

export const SocialDocument = z.object({
  v: z.literal(1),
  platform: SocialPlatform,
  targetId: z.string(),
  targetKind: SocialTargetKind,
  view: z.string(),
  url: z.string(),
  pageName: z.string().nullable(),
  extractor: z.string(),
  items: z.array(SocialItem.extend({ reading: ExtractedPage })),
  /** Why items were dropped while parsing (codes). */
  skipped: z.array(z.string()),
})
export type SocialDocument = z.infer<typeof SocialDocument>

/** What a parser returns for one page. */
export type ParsedSocialPage = {
  pageName: string | null
  /** False when a group shows a join wall instead of its feed. */
  readable: boolean
  items: SocialItem[]
  skipped: string[]
}

export const SOCIAL_DOC_KIND = 'social-posts'
export const SOCIAL_RAW_KIND = 'social-raw'
