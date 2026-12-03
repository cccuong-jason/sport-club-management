import { randomBytes } from 'node:crypto'

/*
 * UUIDv7 (RFC 9562): 48-bit Unix milliseconds, version 7, 74 random bits. Time-ordered,
 * so B-tree inserts stay at the right edge of the index and ids sort by creation time,
 * without exposing a sequence. Within one millisecond in one process, a 12-bit counter
 * (the rand_a field) keeps ids strictly increasing.
 */

let lastMs = -1
let counter = 0

export function uuidv7(now: number = Date.now()): string {
  let ms = Math.max(0, Math.floor(now))
  if (ms <= lastMs) {
    counter++
    if (counter > 0xfff) {
      // Counter exhausted inside one millisecond: borrow the next one.
      lastMs++
      counter = 0
    }
    ms = lastMs
  } else {
    lastMs = ms
    counter = 0
  }
  const b = randomBytes(16)
  b[0] = Math.floor(ms / 2 ** 40) & 0xff
  b[1] = Math.floor(ms / 2 ** 32) & 0xff
  b[2] = (ms >>> 24) & 0xff
  b[3] = (ms >>> 16) & 0xff
  b[4] = (ms >>> 8) & 0xff
  b[5] = ms & 0xff
  b[6] = 0x70 | ((counter >>> 8) & 0x0f)
  b[7] = counter & 0xff
  b[8] = 0x80 | (b[8]! & 0x3f)
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** The millisecond timestamp inside a UUIDv7. */
export function uuidv7Time(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16)
}
