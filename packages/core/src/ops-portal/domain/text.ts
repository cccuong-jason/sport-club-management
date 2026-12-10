/*
 * The raw snapshot viewer (ADR 0044): text only, and with personal data filtered out. Pure.
 *
 * HTML becomes text (scripts, styles and comments dropped, block tags to line breaks, entities
 * decoded); anything else is shown as text when it decodes as UTF-8. Then redactPii() replaces
 * email addresses, phone numbers, 9- and 12-digit identity-like numbers, and links to personal
 * social profiles. A phone number stays visible only when it is a number a venue lists
 * publicly in venue truth (the repository looks the page's numbers up); every other number is
 * masked (owner decision 2026-12-11).
 */

import { toE164 } from '../../venue-truth/domain/normalize'

export const SNAPSHOT_TEXT_MAX = 200_000

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

const BLOCK =
  /<\/?(p|div|br|li|ul|ol|tr|table|h[1-6]|section|article|header|footer|nav|main|aside|blockquote|pre|hr|td|th|dd|dt|dl|form|option)\b[^>]*>/gi

/** Visible text of an HTML document, whitespace collapsed per line. */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(BLOCK, '\n')
    .replace(/<[^>]*>/g, ' ')
  return decodeEntities(text)
    .split('\n')
    .map((l) => l.replace(/[ \t\f\v\r\u00a0]+/g, ' ').trim())
    .filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== ''))
    .join('\n')
    .trim()
}

const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+/g
// Vietnamese numbers: +84 / 84 / 0, then 9 or 10 digits, with spaces, dots or dashes between groups.
const PHONE = /(?<![\w+])(?:\+?84|0)(?:[\s.-]?\d){8,10}(?!\d)/g
const ID_NUMBER = /(?<!\d)(?:\d{12}|\d{9})(?!\d)/g
const PROFILE =
  /https?:\/\/(?:www\.|m\.|web\.)?(?:facebook\.com\/(?:profile\.php\?id=\d+|people\/[^\s"'<>]+)|zalo\.me\/\d{6,}|tiktok\.com\/@[^\s"'<>/]+(?![^\s"'<>]))[^\s"'<>]*/gi

export type RedactionCounts = {
  email: number
  phone: number
  idNumber: number
  profile: number
  /** Numbers left visible because a venue lists them publicly in venue truth. */
  venuePhonesShown: number
}

/** Phone numbers in the text, as E.164 (the form venue truth stores), without repeats. */
export function phoneCandidates(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(PHONE)) {
    const e164 = toE164(m[0])
    if (e164) out.add(e164)
  }
  return [...out].sort()
}

/**
 * Masks personal data. A phone number stays visible only when `venuePhones` (E.164) holds it:
 * a number a venue lists publicly is not personal data (ADR 0044, owner decision 2026-12-11).
 */
export function redactPii(
  text: string,
  venuePhones: ReadonlySet<string> = new Set(),
): { text: string; redacted: RedactionCounts } {
  const kept: string[] = []
  const redacted: RedactionCounts = {
    email: 0,
    phone: 0,
    idNumber: 0,
    profile: 0,
    venuePhonesShown: 0,
  }
  const out = text
    .replace(PROFILE, () => {
      redacted.profile++
      return '[profile]'
    })
    .replace(EMAIL, () => {
      redacted.email++
      return '[email]'
    })
    .replace(PHONE, (m) => {
      const e164 = toE164(m)
      if (e164 && venuePhones.has(e164)) {
        redacted.venuePhonesShown++
        // A placeholder, so the identity-number pass cannot mask the digits afterwards.
        return `\ue000${kept.push(m) - 1}\ue000`
      }
      redacted.phone++
      return '[phone]'
    })
    .replace(ID_NUMBER, () => {
      redacted.idNumber++
      return '[id]'
    })
    .replace(/\ue000(\d+)\ue000/g, (m, i: string) => kept[Number(i)] ?? m)
  return { text: out, redacted }
}

const TEXTUAL = /^(text\/|application\/(json|xml|xhtml\+xml|ld\+json|geo\+json|javascript))/i

export type SnapshotText =
  | { kind: 'text'; text: string; truncated: boolean; redacted: RedactionCounts }
  | { kind: 'binary' }
  /** The row is still listed but retention already collected its bytes. */
  | { kind: 'gone' }

export type DecodedSnapshot =
  { kind: 'plain'; text: string; truncated: boolean } | { kind: 'binary' }

/** A document's bytes as plain text (HTML reduced), cut at `max`; not yet masked. */
export function decodeSnapshot(
  bytes: Uint8Array,
  contentType: string,
  opts: { max?: number } = {},
): DecodedSnapshot {
  if (!TEXTUAL.test(contentType.trim())) return { kind: 'binary' }
  let raw: string
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return { kind: 'binary' }
  }
  const isHtml = /html/i.test(contentType)
  const plain = isHtml ? htmlToText(raw) : raw
  const max = opts.max ?? SNAPSHOT_TEXT_MAX
  const truncated = plain.length > max
  return { kind: 'plain', text: truncated ? plain.slice(0, max) : plain, truncated }
}

/** What the viewer shows for a decoded document, given the venue numbers to leave visible. */
export function maskedSnapshot(
  d: DecodedSnapshot,
  venuePhones?: ReadonlySet<string>,
): SnapshotText {
  if (d.kind === 'binary') return d
  const { text, redacted } = redactPii(d.text, venuePhones)
  return { kind: 'text', text, truncated: d.truncated, redacted }
}

/** What the viewer shows for a document's bytes, with every phone number masked. */
export function snapshotText(
  bytes: Uint8Array,
  contentType: string,
  opts: { max?: number; venuePhones?: ReadonlySet<string> } = {},
): SnapshotText {
  return maskedSnapshot(decodeSnapshot(bytes, contentType, opts), opts.venuePhones)
}
