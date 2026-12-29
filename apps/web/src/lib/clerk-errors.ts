/**
 * What went wrong at Clerk, as a key under `Account.errors`. Clerk's own sentences are never shown: they are
 * English and some say whether an address has an account.
 */
export type AccountProblem =
  | 'emailInvalid'
  | 'codeShort'
  | 'codeWrong'
  | 'codeExpired'
  | 'codeSpent'
  | 'passwordShort'
  | 'passwordLong'
  | 'passwordWeak'
  | 'passwordLeaked'
  | 'passwordSame'
  | 'passwordWrong'
  | 'emailTaken'
  | 'emailOwn'
  | 'googleTaken'
  | 'googleRefused'
  | 'startAgain'
  | 'tooMany'
  | 'offline'
  | 'unexpected'

const CODES: Record<string, AccountProblem> = {
  form_param_format_invalid: 'emailInvalid',
  form_code_incorrect: 'codeWrong',
  // Ours, before anything is asked of Clerk.
  code_short: 'codeShort',
  email_own: 'emailOwn',
  verification_expired: 'codeExpired',
  verification_failed: 'codeSpent',
  user_locked: 'codeSpent',
  form_password_length_too_short: 'passwordShort',
  form_password_length_too_long: 'passwordLong',
  form_password_size_in_bytes_exceeded: 'passwordLong',
  form_password_not_strong_enough: 'passwordWeak',
  form_password_no_uppercase: 'passwordWeak',
  form_password_no_lowercase: 'passwordWeak',
  form_password_no_number: 'passwordWeak',
  form_password_no_special_char: 'passwordWeak',
  form_password_validation_failed: 'passwordWeak',
  form_password_matches_identifier: 'passwordWeak',
  form_password_pwned: 'passwordLeaked',
  form_password_compromised: 'passwordLeaked',
  form_password_incorrect: 'passwordWrong',
  form_password_or_identifier_incorrect: 'passwordWrong',
  form_identifier_exists: 'emailTaken',
  external_account_exists: 'googleTaken',
  oauth_account_already_connected: 'googleTaken',
  oauth_access_denied: 'googleRefused',
  form_new_password_matches_current: 'passwordSame',
  too_many_requests: 'tooMany',
  // The attempt is over at Clerk (an hour old, or used up in another tab).
  resource_not_found: 'startAgain',
  sign_in_not_found: 'startAgain',
  client_state_invalid: 'startAgain',
  verification_missing: 'startAgain',
  verification_not_sent: 'startAgain',
  network_error: 'offline',
}

const field = (e: unknown, key: string): unknown =>
  typeof e === 'object' && e !== null && key in e ? (e as Record<string, unknown>)[key] : undefined

/** Clerk's code: of the first error in an answer of its API, or of an error its script throws itself. */
export function clerkCode(e: unknown): string {
  const errors = field(e, 'errors')
  const code = Array.isArray(errors) ? field(errors[0], 'code') : field(e, 'code')
  return typeof code === 'string' ? code : ''
}

/** The HTTP status of an answer; null when there was none. */
export function clerkStatus(e: unknown): number | null {
  const status = field(e, 'status')
  return typeof status === 'number' && status > 0 ? status : null
}

export function accountProblem(e: unknown): AccountProblem {
  const known = CODES[clerkCode(e)]
  if (known) return known
  const status = clerkStatus(e)
  if (status === 429) return 'tooMany'
  if (status === null && e instanceof TypeError) return 'offline'
  return 'unexpected'
}

/**
 * The refusals of an address that are not about whether it has an account. Any other one is not
 * shown on the page for a forgotten password: that page says the same for every address.
 */
export function addressProblem(e: unknown): AccountProblem | null {
  const problem = accountProblem(e)
  if (problem === 'emailInvalid' || problem === 'tooMany' || problem === 'offline') return problem
  const status = clerkStatus(e)
  return status === null || status >= 500 ? 'unexpected' : null
}

/** Clerk wants a fresh proof of who is asking before it does this. */
export const needsProof = (e: unknown) => clerkCode(e) === 'session_reverification_required'

/** The person closed the question for that proof: nothing happened, and nothing went wrong. */
export const PROOF_CLOSED = { code: 'proof_closed' }
