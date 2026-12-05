import type { SocialHaltReason, SocialPlatform } from '@scm/contract'
import social from '../../config/social.vi.json'
import { alternation, fold } from '../text'

/*
 * The social vocabulary (config/social.vi.json) as matchers. Phrases are folded and matched on
 * word boundaries against folded text.
 */

export type StopMarkers = {
  url: Partial<Record<SocialHaltReason, string[]>>
  html: Partial<Record<SocialHaltReason, string[]>>
  text: Partial<Record<SocialHaltReason, string[]>>
}

export const STOP_MARKERS = social.stop as Record<SocialPlatform, StopMarkers>

/** A word-boundary matcher for folded phrases. */
export function phraseMatcher(phrases: readonly string[]): (folded: string) => boolean {
  if (phrases.length === 0) return () => false
  const re = new RegExp(`(?:^|[^a-z0-9])(?:${alternation(phrases.map(fold))})(?=$|[^a-z0-9])`)
  return (folded) => re.test(folded)
}

export const CUES = {
  venue: phraseMatcher(social.cues.venue),
  contact: phraseMatcher(social.cues.contact),
  personal: phraseMatcher(social.cues.personal),
  opening: phraseMatcher(social.cues.opening),
  address: phraseMatcher(social.cues.address),
  /** Words that make an account name a venue's (stricter than `venue`). */
  venueAccount: phraseMatcher(social.cues.venueAccount),
}

export const VENUE_HANDLE_CUES: readonly string[] = social.cues.venueHandle

/** Folded token sequences that start a venue name, longest first. */
export const VENUE_NAME_PREFIXES: readonly (readonly string[])[] = [
  ...social.venueNamePrefixes,
].sort((a, b) => b.length - a.length)
