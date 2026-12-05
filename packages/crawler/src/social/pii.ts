import { findVnPhones, normalizeVnPhone } from '../normalize/phone'
import { fold } from '../text'
import { CUES } from './vocabulary'

/*
 * Personal data minimisation (ADR 0033; Personal Data Protection Law 2025, Decree 13/2023).
 * Social pages are read for venue facts only:
 * - mentions and links to people's profiles are dropped while the text is built (parsers);
 * - scrubText() removes profile URLs, @handles and e-mail addresses from what is kept;
 * - contactPhones() keeps a phone number only where the text ties it to a venue as its contact.
 */

const FB_HOST = /(^|\.)(facebook|fb)\.com$/i
/** Path heads on Facebook that are not people. */
const FB_NOT_PEOPLE = new Set([
  'hashtag',
  'groups',
  'events',
  'pages',
  'watch',
  'photo',
  'photo.php',
  'photos',
  'story.php',
  'permalink.php',
  'marketplace',
  'reel',
  'reels',
  'videos',
  'media',
  'help',
  'policies',
  'login',
])

/**
 * True for links to a person (or any account we cannot tell from a person): profile.php,
 * /people/..., a group member page, or a bare /<username>. Links leaving Facebook through
 * l.facebook.com (external sites) are not profiles.
 */
export function isFacebookProfileHref(href: string): boolean {
  let u: URL
  try {
    u = new URL(href, 'https://www.facebook.com/')
  } catch {
    return false
  }
  if (!FB_HOST.test(u.hostname)) return false
  if (/^l(m)?\./i.test(u.hostname)) return false
  const parts = u.pathname.split('/').filter(Boolean)
  if (parts.length === 0) return false
  const head = parts[0]!.toLowerCase()
  if (head === 'profile.php' || head === 'people') return true
  if (head === 'groups' && parts[2]?.toLowerCase() === 'user') return true
  if (FB_NOT_PEOPLE.has(head)) return false
  // /<slug>/posts/<id> is a post on a Page or profile: the link text is not a person's name.
  if (parts[1] && ['posts', 'videos', 'photos'].includes(parts[1].toLowerCase())) return false
  return true
}

/** True for links to a TikTok account page other than `allowedHandle`. */
export function isTiktokProfileHref(href: string, allowedHandle?: string | null): boolean {
  let u: URL
  try {
    u = new URL(href, 'https://www.tiktok.com/')
  } catch {
    return false
  }
  if (!/(^|\.)tiktok\.com$/i.test(u.hostname)) return false
  const head = u.pathname.split('/').filter(Boolean)[0] ?? ''
  if (!head.startsWith('@')) return false
  return !allowedHandle || head.slice(1).toLowerCase() !== allowedHandle.toLowerCase()
}

const URL_RE = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:facebook|fb|tiktok|instagram)\.com\/\S*/gi
const EMAIL_RE = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi
const HANDLE_RE = /(^|[\s(,.;:!?])@[A-Za-z0-9._]{2,30}/g

/** Removes social profile URLs, e-mail addresses and @handles; trims; caps the length. */
export function scrubText(text: string, maxChars = 5_000): string {
  return text
    .replace(URL_RE, ' ')
    .replace(EMAIL_RE, ' ')
    .replace(HANDLE_RE, '$1')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, maxChars)
}

/** A line that holds a phone number and (almost) nothing else. */
const bareLine = (line: string) =>
  line.replace(/(?:\+?84|0)[\d\s.()-]{8,14}/g, '').replace(/[^\p{L}\p{N}]+/gu, '').length <= 3

export type PhoneContext = {
  /** The venue's own Page, about tab or TikTok account. */
  venueOwned: boolean
  /** The venue name the item is about (venue-owned or found in the text), if any. */
  venueName: string | null
}

/**
 * Phone numbers (E.164) the text ties to the venue as its contact:
 * - a post that reads as people looking for a team or an opponent keeps none;
 * - venue-owned text: lines with a contact cue, a venue cue or only the number;
 * - other posts (groups): only when they name a venue, on lines with a contact cue (or a bare
 *   number right after one).
 */
export function contactPhones(text: string, ctx: PhoneContext): Set<string> {
  const out = new Set<string>()
  const folded = fold(text)
  if (CUES.personal(folded)) return out
  if (!ctx.venueOwned && !ctx.venueName) return out
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    const phones = findVnPhones(line)
    if (phones.length === 0) return
    const f = fold(line)
    const prev = i > 0 ? fold(lines[i - 1]!) : ''
    const bare = bareLine(line)
    const contact = CUES.contact(f) || (bare && CUES.contact(prev))
    const keep = ctx.venueOwned ? contact || bare || CUES.venue(f) : contact
    if (keep) for (const p of phones) out.add(p)
  })
  return out
}

/** Keeps the raw phone strings whose number is in `allowed`. */
export function filterPhones(raw: readonly string[], allowed: Set<string>): string[] {
  return raw.filter((r) => {
    const n = normalizeVnPhone(r.replace(/^.*zalo\.me\//i, ''))
    return n !== null && allowed.has(n)
  })
}
