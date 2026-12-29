/*
 * The steps of a forgotten password, without Clerk and without a screen: which one comes next, and what is
 * kept in the tab so that a reload stays where it was.
 */

export type ResetStep = 'email' | 'code' | 'password' | 'second' | 'elsewhere'
export type SecondWay = 'totp' | 'phone_code' | 'email_code' | 'backup_code'

export const CODE_LENGTH = 6
/** Wrong codes before a new one is needed. The same for an address without an account. */
export const CODE_TRIES = 3
/** Clerk's codes live this long. */
export const CODE_LIFE_MS = 10 * 60_000
/** Between two codes. */
export const RESEND_WAIT_MS = 30_000
/** Clerk's shortest password (NIST); it checks the rest itself. */
export const PASSWORD_MIN = 8

type Factors = readonly { strategy: string }[]
type Attempt = {
  readonly status: string | null
  readonly identifier: string | null
  readonly supportedSecondFactors: Factors
  readonly firstFactorVerification: { strategy: string | null; status: string | null }
}

/** What this tab remembers of a code that was asked for. Never the code or a password. */
export type Asked = { email: string; sentAt: number; tries: number }

const KEY = 'scm-reset'

export function readAsked(now = Date.now()): Asked | null {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null')
    if (typeof v !== 'object' || v === null) return null
    const { email, sentAt, tries } = v as Record<string, unknown>
    if (typeof email !== 'string' || typeof sentAt !== 'number' || typeof tries !== 'number')
      return null
    // An hour later nobody is in the middle of this any more.
    return now - sentAt > 3_600_000 || sentAt > now ? null : { email, sentAt, tries }
  } catch {
    return null
  }
}

export function keepAsked(asked: Asked | null) {
  try {
    if (asked) sessionStorage.setItem(KEY, JSON.stringify(asked))
    else sessionStorage.removeItem(KEY)
  } catch {
    // Storage is off: only a reload in the middle starts again.
  }
}

export const sameEmail = (a: string | null, b: string) =>
  a !== null && a.trim().toLowerCase() === b.trim().toLowerCase()

/** Digits only, so a code pasted as "123 456" fits. */
export const tidyCode = (raw: string) => raw.replace(/\D/g, '').slice(0, CODE_LENGTH)

/** How Clerk can send a code to this address: to reset, or else to sign in (an account without a password). */
export function codeWay(factors: Factors): 'reset' | 'sign-in' | null {
  const has = (s: string) => factors.some((f) => f.strategy === s)
  if (has('reset_password_email_code')) return 'reset'
  return has('email_code') ? 'sign-in' : null
}

const SECOND: readonly SecondWay[] = ['totp', 'phone_code', 'email_code', 'backup_code']

/** The second checks this page can do, the easiest first. */
export const secondWays = (factors: Factors): SecondWay[] =>
  SECOND.filter((w) => factors.some((f) => f.strategy === w))

/** Where a sign-in goes on after Clerk accepted something. Null: it is finished. */
export function stepAfter(attempt: Attempt): Exclude<ResetStep, 'email' | 'code'> | null {
  switch (attempt.status) {
    case 'complete':
      return null
    case 'needs_new_password':
      return 'password'
    case 'needs_second_factor':
    case 'needs_client_trust':
      return secondWays(attempt.supportedSecondFactors).length > 0 ? 'second' : 'elsewhere'
    default:
      // A check only Clerk's own form can show, or something newer than this page.
      return 'elsewhere'
  }
}

/** The step a page opens on: the one the attempt at Clerk stands at, else what this tab remembers. */
export function openingStep(attempt: Attempt, asked: Asked | null): ResetStep {
  const proved = attempt.firstFactorVerification
  if (attempt.status === 'needs_new_password' && proved.strategy === 'reset_password_email_code')
    return 'password'
  if (!asked) return 'email'
  const waits = attempt.status === 'needs_second_factor' || attempt.status === 'needs_client_trust'
  if (waits && sameEmail(attempt.identifier, asked.email)) {
    const step = stepAfter(attempt)
    if (step) return step
  }
  return 'code'
}
