import { expect, test } from 'vitest'
import { formatDate, formatRelative, formatVnd } from '@/lib/format'

test('formats VND without decimals or dollar signs', () => {
  const s = formatVnd(150000)
  expect(s).toMatch(/^150\.000\s₫$/)
  expect(formatVnd(1_500_000)).toContain('1.500.000')
  expect(s).not.toContain('$')
})

test('formats dates in Vietnam time', () => {
  // 23:30 UTC on the 13th is already the 14th in Hanoi.
  expect(formatDate(new Date('2026-12-13T23:30:00Z'))).toBe('14/12/2026')
})

test('relative time in Vietnamese', () => {
  const now = new Date('2026-12-14T10:00:00Z')
  expect(formatRelative(new Date('2026-12-14T08:00:00Z'), now)).toBe('2 giờ trước')
})
