import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

function getKey(): Buffer {
  const raw = process.env.VOTE_ENC_KEY
  if (!raw) throw new Error('VOTE_ENC_KEY not configured')
  return createHash('sha256').update(raw).digest()
}

/** Legacy AES-256-CBC format `ivHex:dataHex`. Replaced by AES-GCM with the Postgres move. */
export function encryptSelections(plain: string): string {
  const key = getKey()
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', key, iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return iv.toString('hex') + ':' + enc.toString('hex')
}

export function decryptSelections(enc: string): string {
  const key = getKey()
  const [ivHex = '', dataHex = ''] = enc.split(':')
  const decipher = createDecipheriv('aes-256-cbc', key, Buffer.from(ivHex, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString(
    'utf8',
  )
}
