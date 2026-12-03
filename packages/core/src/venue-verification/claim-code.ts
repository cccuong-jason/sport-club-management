import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { formatCode } from './domain/claims'
import { VerificationError } from './domain/errors'

/*
 * One-time claim codes. Six random digits; only an HMAC-SHA256 keyed by a server secret
 * (VENUE_CLAIM_CODE_SECRET) is stored, bound to the claim id, so a database leak does not
 * let anyone brute-force the 10^6 codes offline. Codes are never logged or returned.
 */

export const MIN_CLAIM_SECRET_LENGTH = 32

export type ClaimCodeHasher = {
  hash(claimId: string, code: string): string
  matches(claimId: string, code: string, storedHash: string): boolean
}

export function claimCodeHasher(secret: string | undefined): ClaimCodeHasher {
  if (!secret || secret.length < MIN_CLAIM_SECRET_LENGTH) {
    throw new VerificationError(
      'claims_not_configured',
      `VENUE_CLAIM_CODE_SECRET must be at least ${MIN_CLAIM_SECRET_LENGTH} characters`,
    )
  }
  const hash = (claimId: string, code: string) =>
    createHmac('sha256', secret).update(`${claimId}:${code}`).digest('hex')
  return {
    hash,
    matches(claimId, code, storedHash) {
      const a = Buffer.from(hash(claimId, code), 'hex')
      const b = Buffer.from(storedHash, 'hex')
      return a.length === b.length && timingSafeEqual(a, b)
    },
  }
}

export function generateClaimCode(): string {
  return formatCode(randomInt(0, 1_000_000))
}
