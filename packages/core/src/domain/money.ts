/**
 * Money is integer VND. These helpers parse user input and guard arithmetic;
 * formatting for display lives in the UI layer (Intl vi-VN).
 */
export function parseVnd(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw > 0 ? raw : null
  if (typeof raw !== 'string') return null
  const digits = raw.replace(/[\s.,\u20ab\u0111]/gi, '')
  if (!/^\d+$/.test(digits)) return null
  const n = Number(digits)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

export function sumVnd(values: ReadonlyArray<number>): number {
  const total = values.reduce((a, b) => a + b, 0)
  if (!Number.isSafeInteger(total)) throw new RangeError('VND total exceeds safe integer range')
  return total
}
