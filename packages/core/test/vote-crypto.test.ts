import { afterEach, beforeEach, expect, test } from 'vitest'
import { decryptSelections, encryptSelections } from '../src/security/vote-crypto'

let previous: string | undefined
beforeEach(() => {
  previous = process.env.VOTE_ENC_KEY
  process.env.VOTE_ENC_KEY = 'test-key'
})
afterEach(() => {
  if (previous === undefined) delete process.env.VOTE_ENC_KEY
  else process.env.VOTE_ENC_KEY = previous
})

test('encrypt/decrypt roundtrip', () => {
  const plain = JSON.stringify({ first: 'u1', second: 'u2', third: 'u3' })
  const enc = encryptSelections(plain)
  expect(enc).not.toContain('u1')
  expect(decryptSelections(enc)).toBe(plain)
})

test('throws when vote encryption key is missing', () => {
  delete process.env.VOTE_ENC_KEY
  expect(() => encryptSelections('payload')).toThrow('VOTE_ENC_KEY not configured')
})
