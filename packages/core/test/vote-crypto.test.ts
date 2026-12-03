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
  // Long, distinctive ids: a short id like 'u1' can appear in random base64 by chance.
  const ids = ['member-7f3c9a21', 'member-b80e44d5', 'member-c2a91f60']
  const plain = JSON.stringify({ first: ids[0], second: ids[1], third: ids[2] })
  const enc = encryptSelections(plain)
  for (const id of ids) expect(enc).not.toContain(id)
  expect(decryptSelections(enc)).toBe(plain)
})

test('throws when vote encryption key is missing', () => {
  delete process.env.VOTE_ENC_KEY
  expect(() => encryptSelections('payload')).toThrow('VOTE_ENC_KEY not configured')
})

test('ciphertext is authenticated: tampering fails', () => {
  const enc = encryptSelections('{"first":"a"}')
  const parts = enc.split(':')
  const data = Buffer.from(parts[3]!, 'base64')
  data[0] = data[0]! ^ 1
  parts[3] = data.toString('base64')
  expect(() => decryptSelections(parts.join(':'))).toThrow()
})

test('accepts a base64 32-byte key and still reads legacy CBC ballots', async () => {
  const { createCipheriv, createHash, randomBytes } = await import('node:crypto')
  process.env.VOTE_ENC_KEY = randomBytes(32).toString('base64')
  expect(decryptSelections(encryptSelections('x'))).toBe('x')
  const iv = randomBytes(16)
  const key = createHash('sha256').update(process.env.VOTE_ENC_KEY).digest()
  const c = createCipheriv('aes-256-cbc', key, iv)
  const legacy =
    iv.toString('hex') + ':' + Buffer.concat([c.update('old'), c.final()]).toString('hex')
  expect(decryptSelections(legacy)).toBe('old')
})
