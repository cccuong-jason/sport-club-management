import { describe, expect, test } from 'vitest'
import { DomainError, IdentityConflictError } from '../src/domain'

describe('IdentityConflictError (ADR 0041)', () => {
  test('a conflict with the specific sign-up code', () => {
    const e = new IdentityConflictError()
    expect(e).toBeInstanceOf(DomainError)
    expect(e).toMatchObject({
      code: 'conflict',
      problemCode: 'identity_email_conflict',
      name: 'IdentityConflictError',
    })
    expect(e.message).not.toContain('@')
  })
})
