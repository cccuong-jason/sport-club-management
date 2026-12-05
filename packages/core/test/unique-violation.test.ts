import { describe, expect, it } from 'vitest'
import { isUniqueViolation } from '../src/matches/repository/tx'

describe('isUniqueViolation', () => {
  const pglite = { code: '23505', constraint: 'k_unique' }
  const postgresJs = { code: '23505', constraint_name: 'k_unique' }

  it('reads the constraint name of PGlite and of postgres.js errors', () => {
    expect(isUniqueViolation(pglite, 'k_unique')).toBe(true)
    expect(isUniqueViolation(postgresJs, 'k_unique')).toBe(true)
    expect(isUniqueViolation(postgresJs, 'other')).toBe(false)
    expect(isUniqueViolation(pglite, 'other')).toBe(false)
  })

  it('follows the cause chain drizzle adds', () => {
    expect(isUniqueViolation(new Error('wrapped', { cause: postgresJs }), 'k_unique')).toBe(true)
    expect(isUniqueViolation(new Error('wrapped', { cause: postgresJs }))).toBe(true)
  })

  it('is false for other errors and non-objects', () => {
    expect(isUniqueViolation({ code: '23503' })).toBe(false)
    expect(isUniqueViolation(null)).toBe(false)
    expect(isUniqueViolation('23505')).toBe(false)
  })
})
