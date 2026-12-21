import { describe, expect, test } from 'vitest'
import { formatVndCompact } from '@/lib/money'

const units = { thousands: (a: string) => `${a}K`, millions: (a: string) => `${a}M` }

describe('formatVndCompact', () => {
  test('thousands and millions, in vi-VN digits', () => {
    expect(formatVndCompact(150_000, units)).toBe('150K')
    expect(formatVndCompact(225_000, units)).toBe('225K')
    expect(formatVndCompact(150_500, units)).toBe('150,5K')
    expect(formatVndCompact(1_000_000, units)).toBe('1M')
    expect(formatVndCompact(1_800_000, units)).toBe('1,8M')
    expect(formatVndCompact(1_250_000, units)).toBe('1,25M')
  })
  test('under a thousand stays the full amount', () => {
    expect(formatVndCompact(500, units)).toContain('500')
    expect(formatVndCompact(500, units)).not.toContain('K')
  })
})
