/*
 * Text and identifier normalization for matching venues across sources.
 * Pure and isomorphic (no Node APIs).
 */

/** D with stroke (U+0110, U+0111), built from code points so this file stays ASCII. */
const D_STROKE = new RegExp(`[${String.fromCodePoint(0x110, 0x111)}]`, 'g')

/** Lowercase, strip diacritics (including the Vietnamese d with stroke), ASCII only. */
export function foldAccents(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(D_STROKE, 'd')
    .toLowerCase()
}

/** Folded, punctuation turned into spaces, single-spaced. */
export function simplifyText(s: string): string {
  return foldAccents(s)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/*
 * Generic words that say "football pitch" or name a place rather than the venue, in
 * accent-folded form. Matching data, not user-facing text. Longer phrases first.
 */
const GENERIC_PHRASES = [
  'san bong da mini',
  'san bong da',
  'san bong mini',
  'san bong',
  'san co nhan tao',
  'san co tu nhien',
  'san co',
  'san 5 nguoi',
  'san 7 nguoi',
  'san 11 nguoi',
  'san 5',
  'san 7',
  'san 11',
  'cum san',
  'khu the thao',
  'trung tam the thao',
  'the thao',
  'bong da',
  'co nhan tao',
  'nhan tao',
  'football pitch',
  'football',
  'soccer',
  'futsal',
  'pitch',
  'stadium',
  'arena',
  'sports',
  'sport',
  'club',
  'mini',
  'san',
]

/** Administrative words and district or city names (Ho Chi Minh City and Hanoi). */
const PLACE_PHRASES = [
  'thanh pho ho chi minh',
  'ho chi minh',
  'thanh pho',
  'sai gon',
  'ha noi',
  'hcm',
  'tphcm',
  'tp',
  'binh thanh',
  'go vap',
  'tan binh',
  'tan phu',
  'phu nhuan',
  'thu duc',
  'binh tan',
  'binh chanh',
  'nha be',
  'hoc mon',
  'cu chi',
  'can gio',
  'cau giay',
  'dong da',
  'ba dinh',
  'hoan kiem',
  'hai ba trung',
  'thanh xuan',
  'hoang mai',
  'long bien',
  'tay ho',
  'nam tu liem',
  'bac tu liem',
  'ha dong',
]

const STOP_PHRASES = [...GENERIC_PHRASES, ...PLACE_PHRASES].sort((a, b) => b.length - a.length)

/** "quan 7", "q 7", "q7", "phuong 12", "p12", "district 1", "huyen" ... */
const ADMIN_UNIT = /\b(quan|q|phuong|p|huyen|district|ward)\s?\d{0,2}\b/g

function removePhrases(text: string, phrases: readonly string[]): string {
  let out = ` ${text} `
  for (const phrase of phrases) {
    const needle = ` ${phrase} `
    while (out.includes(needle)) out = out.replace(needle, ' ')
  }
  return out.replace(/\s+/g, ' ').trim()
}

/**
 * The distinctive part of a venue name, for similarity: accent-insensitive, without
 * generic words ("san bong", "san co nhan tao") or district names.
 */
export function normalizeVenueName(name: string): string {
  const simple = simplifyText(name).replace(ADMIN_UNIT, ' ')
  return removePhrases(simple.replace(/\s+/g, ' ').trim(), STOP_PHRASES)
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (const word of s.split(' ').filter(Boolean)) {
    const padded = `  ${word} `
    for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3))
  }
  return out
}

/** pg_trgm-style similarity (Jaccard over word trigrams) of two already-normalized strings. */
export function trigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  const ta = trigrams(a)
  const tb = trigrams(b)
  let shared = 0
  for (const t of ta) if (tb.has(t)) shared++
  return shared / (ta.size + tb.size - shared)
}

/** Similarity of two raw venue names after normalization (0..1). */
export function nameSimilarity(a: string, b: string): number {
  return trigramSimilarity(normalizeVenueName(a), normalizeVenueName(b))
}

/**
 * The numbers in two names differ ("Hoa Mai 1" vs "Hoa Mai 2", "Hoa Mai" vs "Hoa Mai 2"):
 * likely sibling venues, never a clear match.
 */
export function namesHaveConflictingNumbers(a: string, b: string): boolean {
  const nums = (s: string) => new Set(normalizeVenueName(s).match(/\d+/g) ?? [])
  const na = nums(a)
  const nb = nums(b)
  return na.size !== nb.size || [...na].some((n) => !nb.has(n))
}

const ADDRESS_NOISE = [
  'viet nam',
  'vietnam',
  'duong',
  'pho',
  'phuong',
  'quan',
  'huyen',
  'thanh pho',
  'tp',
  'hcm',
  'tphcm',
  'ho chi minh',
  'ha noi',
  'so',
  'p',
  'q',
  'd',
].sort((a, b) => b.length - a.length)

/** Address tokens for comparison: folded, without street/ward/district words. */
export function normalizeAddress(address: string): string {
  return removePhrases(simplifyText(address), ADDRESS_NOISE)
}

/** Jaccard similarity of address tokens (0..1). */
export function addressSimilarity(a: string, b: string): number {
  const ta = new Set(normalizeAddress(a).split(' ').filter(Boolean))
  const tb = new Set(normalizeAddress(b).split(' ').filter(Boolean))
  if (ta.size === 0 || tb.size === 0) return 0
  let shared = 0
  for (const t of ta) if (tb.has(t)) shared++
  return shared / (ta.size + tb.size - shared)
}

/**
 * Phone number to E.164, Vietnam (+84) by default: "090 123 4567" -> "+84901234567",
 * "0084 90..." and "84 90..." too. Returns null when it cannot be a phone number.
 */
export function toE164(raw: string, defaultCountryCode = '84'): string | null {
  const trimmed = raw.trim()
  const plus = trimmed.startsWith('+')
  let digits = trimmed.replace(/\D/g, '')
  if (!digits) return null
  if (plus) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2)
  } else if (digits.startsWith('0')) {
    digits = defaultCountryCode + digits.slice(1)
  } else if (!digits.startsWith(defaultCountryCode) || digits.length < 11) {
    digits = defaultCountryCode + digits
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null
  return `+${digits}`
}

/** Website identity: host without www/m, path without trailing slash; no scheme, query or hash. */
export function normalizeWebsite(url: string): string {
  try {
    const u = new URL(url.includes('://') ? url : `https://${url}`)
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '')
    const path = u.pathname.replace(/\/+$/, '').toLowerCase()
    return `${host}${path}`
  } catch {
    return url.trim().toLowerCase()
  }
}

/** URL-safe slug from any text (accent-folded). */
export function slugify(s: string, maxLength = 80): string {
  return simplifyText(s).replace(/\s+/g, '-').slice(0, maxLength).replace(/-+$/, '') || 'venue'
}

/** JSON with sorted object keys, so equal values always serialize the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/** Small fast non-cryptographic hash (cyrb53) as 14 hex chars. For keys, not for security. */
export function shortHash(s: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return n.toString(16).padStart(14, '0')
}
