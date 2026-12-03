import { describe, expect, test } from 'vitest'
import { fixedWindowLimiter } from '../src/rate-limit'

describe('fixedWindowLimiter', () => {
  test('allows the limit, refuses the next, resets after the window', () => {
    const l = fixedWindowLimiter({ limit: 2, windowMs: 1000 })
    expect(l.take('k', 0)).toEqual({ allowed: true, limit: 2, remaining: 1, resetMs: 1000 })
    expect(l.take('k', 400)).toEqual({ allowed: true, limit: 2, remaining: 0, resetMs: 600 })
    expect(l.take('k', 999)).toEqual({ allowed: false, limit: 2, remaining: 0, resetMs: 1 })
    expect(l.take('k', 1000)).toEqual({ allowed: true, limit: 2, remaining: 1, resetMs: 1000 })
  })

  test('keys are independent', () => {
    const l = fixedWindowLimiter({ limit: 1, windowMs: 1000 })
    expect(l.take('a', 0).allowed).toBe(true)
    expect(l.take('a', 1).allowed).toBe(false)
    expect(l.take('b', 1).allowed).toBe(true)
  })

  test('memory is capped: the oldest key is evicted first', () => {
    const l = fixedWindowLimiter({ limit: 1, windowMs: 1000, maxKeys: 2 })
    l.take('a', 0)
    l.take('b', 0)
    l.take('c', 0) // evicts a
    expect(l.take('a', 1).allowed).toBe(true)
    expect(l.take('c', 1).allowed).toBe(false)
  })
})
