/*
 * SMS text rules (ADR 0030). Messages go out as plain GSM-7 (no Unicode): a Unicode SMS
 * holds 70 characters instead of 160 and costs more segments, so Vietnamese text is sent
 * without accents. Pure and isomorphic.
 */

/** One GSM-7 segment; a longer message is split into 153-character parts. */
export const GSM7_SINGLE = 160
export const GSM7_MULTIPART = 153

/** D with stroke (U+0110, U+0111), built from code points so this file stays ASCII. */
const D_UPPER = String.fromCodePoint(0x110)
const D_LOWER = String.fromCodePoint(0x111)

/**
 * Characters we send: printable ASCII that is in the GSM 03.38 basic set (one septet each).
 * Left out: the extension characters `[ ] { } \ ^ ~ |` (two septets each) and the backtick
 * (not in GSM-7 at all).
 */
const SAFE = /^[A-Za-z0-9 !"#$%&'()*+,\-./:;<=>?@_]*$/

export function isGsm7Safe(s: string): boolean {
  return SAFE.test(s)
}

/**
 * Text as we send it: accents removed (case kept), D with stroke to D, brackets to
 * parentheses, other characters outside the safe set dropped, whitespace collapsed.
 */
export function toSmsText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replaceAll(D_UPPER, 'D')
    .replaceAll(D_LOWER, 'd')
    .replace(/[[{]/g, '(')
    .replace(/[\]}]/g, ')')
    .replace(/[^A-Za-z0-9 !"#$%&'()*+,\-./:;<=>?@_\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Segments a GSM-7 text of this length costs (0 for an empty text). */
export function smsSegments(text: string): number {
  const n = text.length
  if (n === 0) return 0
  return n <= GSM7_SINGLE ? 1 : Math.ceil(n / GSM7_MULTIPART)
}

/** Cuts to at most `max` characters without leaving a trailing space. */
export function clip(s: string, max: number): string {
  if (max <= 0) return ''
  return s.length <= max ? s : s.slice(0, max).trimEnd()
}
