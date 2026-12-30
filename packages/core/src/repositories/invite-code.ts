import { randomBytes } from 'node:crypto'

/** Short, unambiguous, cryptographically random invite code. */
export function newInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('')
}
