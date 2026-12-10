import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { PhoneVerificationError } from './errors'

/*
 * Phone codes (ADR 0041): six random digits. Only an HMAC-SHA256 keyed by a server secret
 * (PHONE_VERIFICATION_SECRET) is stored, bound to the verification id and the number, so a
 * database leak does not let anyone brute-force the 10^6 codes offline, and a code for one
 * number never works for another. Codes are never logged, stored or returned.
 */

export const MIN_PHONE_SECRET_LENGTH = 32

export type PhoneCodeHasher = {
  hash(verificationId: string, phoneE164: string, code: string): string
  matches(verificationId: string, phoneE164: string, code: string, storedHash: string): boolean
}

export function phoneCodeHasher(secret: string | undefined): PhoneCodeHasher {
  if (!secret || secret.length < MIN_PHONE_SECRET_LENGTH) {
    throw new PhoneVerificationError('phone_verification_not_configured')
  }
  const hash = (id: string, phone: string, code: string) =>
    createHmac('sha256', secret).update(`${id}:${phone}:${code}`).digest('hex')
  return {
    hash,
    matches(id, phone, code, storedHash) {
      const a = Buffer.from(hash(id, phone, code), 'hex')
      const b = Buffer.from(storedHash, 'hex')
      return a.length === b.length && timingSafeEqual(a, b)
    },
  }
}

/** Six digits, zero-padded. */
export function generatePhoneCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}
