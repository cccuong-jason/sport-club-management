/*
 * UUIDv7 (RFC 9562): 48-bit Unix milliseconds, version 7, then random bits.
 * Ids sort by creation time, so b-tree inserts stay at the right edge of the
 * index and "newest first" is an index scan. Within one millisecond a 12-bit
 * counter (rand_a) keeps ids from one process strictly increasing.
 */

let lastMs = -1
let seq = 0

const hex = (n: number, width: number) => n.toString(16).padStart(width, '0')

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n)
  globalThis.crypto.getRandomValues(b)
  return b
}

/** A new UUIDv7. `nowMs` and `random` are injectable for tests. */
export function uuidv7(
  nowMs: number = Date.now(),
  random: (n: number) => Uint8Array = randomBytes,
): string {
  let ms = Math.max(0, Math.floor(nowMs))
  if (ms <= lastMs) {
    ms = lastMs
    seq++
    if (seq > 0xfff) {
      // Counter exhausted inside one millisecond: borrow the next millisecond.
      ms = lastMs + 1
      seq = 0
    }
  } else {
    seq = random(2).reduce((a, b) => (a << 8) | b, 0) & 0x3ff // leave headroom for increments
  }
  lastMs = ms
  const r = random(8)
  const timeHex = hex(ms, 12).slice(-12)
  const randA = hex(0x7000 | seq, 4)
  const variant = hex(0x80 | (r[0]! & 0x3f), 2) + hex(r[1]!, 2)
  const tail = Array.from(r.slice(2), (b) => hex(b, 2)).join('')
  return `${timeHex.slice(0, 8)}-${timeHex.slice(8, 12)}-${randA}-${variant}-${tail}`
}

/** Milliseconds encoded in a UUIDv7. */
export function uuidv7Time(id: string): number {
  return parseInt(id.replace(/-/g, '').slice(0, 12), 16)
}

export const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** Test hook: forget the monotonic state. */
export function resetUuidv7State() {
  lastMs = -1
  seq = 0
}
