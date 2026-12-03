/*
 * UUID version 7 (RFC 9562): 48-bit Unix milliseconds, version, 74 random
 * bits. Time-ordered, so new rows land at the right edge of the primary key
 * index, and opaque enough to expose (no sequence to enumerate). Web Crypto
 * only, so the module stays isomorphic.
 */

export type RandomFill = (bytes: Uint8Array) => Uint8Array

const webRandom: RandomFill = (bytes) => globalThis.crypto.getRandomValues(bytes)

export function uuidv7(now: number = Date.now(), random: RandomFill = webRandom): string {
  if (!Number.isSafeInteger(now) || now < 0 || now >= 2 ** 48) {
    throw new RangeError('uuidv7 needs a millisecond timestamp in 0..2^48')
  }
  const b = random(new Uint8Array(16))
  let ms = now
  for (let i = 5; i >= 0; i--) {
    b[i] = ms % 256
    ms = Math.floor(ms / 256)
  }
  b[6] = (b[6]! & 0x0f) | 0x70
  b[8] = (b[8]! & 0x3f) | 0x80
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The millisecond timestamp encoded in a UUIDv7. */
export function uuidv7Time(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16)
}
