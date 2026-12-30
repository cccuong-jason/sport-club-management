import { expect, test } from 'vitest'
import { accountProblem, addressProblem, clerkCode, clerkStatus } from '@/lib/clerk-errors'

const answer = (code: string, status = 422) => ({ status, errors: [{ code }] })

test('codes of the API and of the script become problems of ours', () => {
  expect(clerkCode(answer('form_code_incorrect'))).toBe('form_code_incorrect')
  expect(clerkCode({ code: 'network_error' })).toBe('network_error')
  expect(clerkCode(null)).toBe('')
  expect(clerkStatus({ status: 0 })).toBeNull()
  expect(accountProblem(answer('form_password_pwned'))).toBe('passwordLeaked')
  expect(accountProblem(answer('verification_failed'))).toBe('codeSpent')
  expect(accountProblem(answer('something_new', 429))).toBe('tooMany')
  expect(accountProblem(new TypeError('Failed to fetch'))).toBe('offline')
  expect(accountProblem(answer('something_new'))).toBe('unexpected')
})

test('what would tell that an address has no account, or a locked one, is not told', () => {
  for (const code of [
    'form_identifier_not_found',
    'user_locked',
    'strategy_for_user_invalid',
    'user_banned',
    'something_new',
  ])
    expect(addressProblem(answer(code, code === 'user_locked' ? 403 : 422)), code).toBeNull()
  expect(addressProblem(answer('form_param_format_invalid'))).toBe('emailInvalid')
  expect(addressProblem(answer('too_many_requests', 429))).toBe('tooMany')
  expect(addressProblem(answer('internal_error', 500))).toBe('unexpected')
  expect(addressProblem({ code: 'network_error' })).toBe('offline')
})
