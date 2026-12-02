import { expect, test } from 'vitest'
import { cn } from '@/lib/utils'

test('cn merges class names and resolves Tailwind conflicts', () => {
  expect(cn('px-2', undefined, null, 'px-4', 'text-sm')).toBe('px-4 text-sm')
})
