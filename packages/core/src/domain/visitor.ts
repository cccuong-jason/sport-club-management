/*
 * What somebody without an account may read about the people behind a game (ADR 0053): one rule for the
 * public API and the landing page. No dependencies: the web's client code uses `givenName` too.
 */

/** Vietnamese names end with the given name ("Nguyen Van Nam" is Nam). Empty stays empty. */
export const givenName = (name: string): string => name.trim().split(/\s+/).at(-1) ?? ''

// Invisible characters, and the marks that turn a digit into an emoji: they hide a number from a search.
const HIDDEN = /[\u00ad\u200b-\u200f\u2060\ufeff]|\ufe0f|\u20e3/g

const NUMBERS: readonly RegExp[] = [
  // Eight digits or more in a row, at most one mark between them: a phone or an account number.
  /\d(?:[\s.\-_]?\d){7,}/,
  // A Vietnamese number (0..., 84..., +84...) however it is broken up. Not over a colon (a time), and not
  // from the middle of an amount ("50.000 - 100.000").
  /(?<!\d[.,]?)(?:0|84)(?:[\s.,\-_/()|*+~]{0,3}\d){8,}/,
]

const NAMED: readonly RegExp[] = [
  // An address, a handle, or an "at" written out in brackets.
  /\S\s?@\s?[a-z0-9-]+\s?\.\s?[a-z]|@[a-z_]|[([{]\s?at\s?[)\]}]/,
  /\b(?:g|hot)mail\b/,
  // Any link.
  /https?:|\bwww\.|\b[a-z0-9-]+\.(?:com|vn|me|net|org|info|ly|gg|app|io|xyz)\b/,
  // The places people are found at, named in any way ("Za lo: ...").
  /\bz[\s._-]?a[\s._-]?l[\s._-]?o\b/,
  /\b(?:face\s?book|fb|messenger|telegram|whatsapp|viber|instagram|insta|tiktok|wechat|discord)\b/,
]

/**
 * Whether a text holds a phone number, a link, an address or another way to contact somebody. Rather one
 * harmless note too many than one number: a number written in words is still missed.
 */
export function hasContact(text: string): boolean {
  const plain = text.normalize('NFKC').replace(HIDDEN, '').toLowerCase()
  // The letter o written for a zero.
  const digits = plain.replace(/(?<=\d[\s.-]?)o|o(?=[\s.-]?\d)/g, '0')
  return NUMBERS.some((r) => r.test(digits)) || NAMED.some((r) => r.test(plain))
}

/** A note as typed, or nothing at all when it holds a way to contact somebody. */
export const noteForVisitor = (note: string | null): string | null =>
  note !== null && hasContact(note) ? null : note

/** A game as a visitor reads it: the host by given name only, and no note with a contact in it. */
export const gameForVisitor = <G extends { organiserName: string; note: string | null }>(
  game: G,
): G => ({
  ...game,
  organiserName: givenName(game.organiserName),
  note: noteForVisitor(game.note),
})

/**
 * Who reads an open list. `visitor` is the default, so a caller that forgets it shows less, not more.
 * Only a reader who has proved a session may ask for `signed_in`, and that answer must never be cached publicly.
 */
export type Audience = 'visitor' | 'signed_in'
