import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto'

let cachedKey: { raw: string; key: Buffer } | null = null

function rawKey(): string {
  const raw = process.env.VOTE_ENC_KEY
  if (!raw) throw new Error('VOTE_ENC_KEY not configured')
  return raw
}

/**
 * VOTE_ENC_KEY is either 32 random bytes in base64 (`openssl rand -base64 32`)
 * or a passphrase, which is stretched with scrypt.
 */
function getKey(): Buffer {
  const raw = rawKey()
  if (cachedKey?.raw === raw) return cachedKey.key
  const decoded = Buffer.from(raw, 'base64')
  const key =
    decoded.length === 32 && decoded.toString('base64') === raw
      ? decoded
      : scryptSync(raw, 'scm-vote-v2', 32)
  cachedKey = { raw, key }
  return key
}

/** AES-256-GCM, authenticated. Format: `v2:<iv b64>:<tag b64>:<ciphertext b64>`. */
export function encryptSelections(plain: string): string {
  const key = getKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v2', iv.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':')
}

export function decryptSelections(enc: string): string {
  if (enc.startsWith('v2:')) {
    const [, iv = '', tag = '', data = ''] = enc.split(':')
    const decipher = createDecipheriv('aes-256-gcm', getKey(), Buffer.from(iv, 'base64'))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString(
      'utf8',
    )
  }
  // Legacy (Mongo era) AES-256-CBC `ivHex:dataHex` with a SHA-256 key. Read-only.
  const legacyKey = createHash('sha256').update(rawKey()).digest()
  const [ivHex = '', dataHex = ''] = enc.split(':')
  const decipher = createDecipheriv('aes-256-cbc', legacyKey, Buffer.from(ivHex, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString(
    'utf8',
  )
}
