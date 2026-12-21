/*
 * Deposit reference codes, written by the payer into the bank transfer
 * content. Constraints: ASCII only (banks drop accents), short (the QR purpose
 * field holds 25 characters and some banks keep fewer), case-insensitive,
 * robust to banks adding the sender's name or spaces around it, and
 * collision-safe (40 random bits, plus a unique index and a retry).
 *
 * Format: "DP" + 8 random Crockford base-32 symbols + 1 Luhn mod 32 check
 * symbol, e.g. DP7K3M9QXA5 (11 characters). The check symbol catches every
 * single-character typo and most swaps of two adjacent characters.
 */

export const REFERENCE_PREFIX = 'DP'
/** Prefix of settlement obligation references (refunds between the clubs, ADR 0026). */
export const OBLIGATION_REFERENCE_PREFIX = 'RF'
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const RANDOM_LENGTH = 8
export const REFERENCE_LENGTH = REFERENCE_PREFIX.length + RANDOM_LENGTH + 1

function luhnCheckSymbol(body: string): string {
  const n = ALPHABET.length
  let factor = 2
  let sum = 0
  for (let i = body.length - 1; i >= 0; i--) {
    let addend = factor * ALPHABET.indexOf(body[i]!)
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / n) + (addend % n)
    sum += addend
  }
  return ALPHABET[(n - (sum % n)) % n]!
}

export type RandomBytes = (length: number) => Uint8Array

const cryptoRandom: RandomBytes = (length) =>
  globalThis.crypto.getRandomValues(new Uint8Array(length))

export function generateReferenceCode(
  random: RandomBytes = cryptoRandom,
  prefix: string = REFERENCE_PREFIX,
): string {
  // 256 is a multiple of 32, so masking keeps every symbol equally likely.
  const body = Array.from(random(RANDOM_LENGTH), (b) => ALPHABET[b & 31]).join('')
  return prefix + body + luhnCheckSymbol(body)
}

export function isValidReferenceCode(code: string, prefix: string = REFERENCE_PREFIX): boolean {
  if (code.length !== prefix.length + RANDOM_LENGTH + 1 || !code.startsWith(prefix)) return false
  const rest = code.slice(prefix.length)
  if ([...rest].some((c) => !ALPHABET.includes(c))) return false
  return luhnCheckSymbol(rest.slice(0, -1)) === rest.slice(-1)
}

/** Crockford decoding of look-alike letters. */
const LOOKALIKE: Record<string, string> = { O: '0', I: '1', L: '1' }

/**
 * Every valid reference code found anywhere in a transfer content, however the
 * bank or the payer wrapped it ("NGUYEN VAN A TRANSFER dp7k-3m9q xa5 DEPOSIT").
 */
export function extractReferenceCodes(text: string, prefix: string = REFERENCE_PREFIX): string[] {
  const squashed = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u0110\u0111]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  const found = new Set<string>()
  for (let i = squashed.indexOf(prefix); i >= 0; i = squashed.indexOf(prefix, i + 1)) {
    const tail = squashed
      .slice(i + prefix.length, i + prefix.length + RANDOM_LENGTH + 1)
      .replace(/[OIL]/g, (c) => LOOKALIKE[c]!)
    const candidate = prefix + tail
    if (isValidReferenceCode(candidate, prefix)) found.add(candidate)
  }
  return [...found]
}
