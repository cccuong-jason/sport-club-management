import type { SignInAttempt } from '../ports'

/*
 * A stand-in for Clerk's sign-in attempt, for tests only: the statuses and error codes of Clerk's API,
 * the attempt kept over a reload as Clerk keeps it. Who the person is decides what happens.
 */

type Person = {
  /** The test user signed in at the end (`/api/test-auth`). */
  as: string
  first: string[]
  second?: string[]
  /** What the attempt becomes after the password (or the code, without one). */
  after?: 'complete' | 'needs_second_factor' | 'needs_client_trust' | 'needs_protect_check'
}

const RESET = 'reset_password_email_code'
export const FAKE_PEOPLE: Record<string, Person> = {
  'player@e2e.test': { as: 'e2e_player', first: ['password', RESET] },
  // Made with Google, and Clerk sends sign-in codes.
  'google-code@e2e.test': { as: 'e2e_player', first: ['oauth_google', 'email_code'] },
  // Made with Google, and Google is the only way in.
  'google-only@e2e.test': { as: 'e2e_player', first: ['oauth_google'] },
  'two-steps@e2e.test': {
    as: 'e2e_player',
    first: ['password', RESET],
    second: ['totp', 'backup_code'],
    after: 'needs_second_factor',
  },
  'new-device@e2e.test': {
    as: 'e2e_player',
    first: ['password', RESET],
    second: ['email_code'],
    after: 'needs_client_trust',
  },
  'odd@e2e.test': {
    as: 'e2e_player',
    first: ['password', RESET],
    after: 'needs_protect_check',
  },
}
export const FAKE_CODE = '424242'
export const FAKE_OLD_CODE = '111111'

type State = { status: string; identifier: string | null; strategy: string | null; proved: boolean }
const KEY = 'fake-clerk-sign-in'
const EMPTY: State = {
  status: 'needs_identifier',
  identifier: null,
  strategy: null,
  proved: false,
}

export const clerkRefusal = (code: string, status = 422) => ({ status, errors: [{ code }] })
const ok = { error: null }

export class FakeSignIn implements SignInAttempt {
  private state: State = EMPTY
  private listeners = new Set<() => void>()
  /** What was asked of Clerk, for the unit tests. */
  readonly calls: string[] = []
  lastSignOutOthers: boolean | null = null

  constructor(
    private readonly signInAs: (as: string) => Promise<void>,
    private readonly wait = 0,
  ) {
    try {
      this.state = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') ?? EMPTY
    } catch {
      // Starts empty.
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  snapshot = () => this.state

  private async answer(call: string) {
    this.calls.push(call)
    if (this.wait) await new Promise((r) => setTimeout(r, this.wait))
  }
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch }
    sessionStorage.setItem(KEY, JSON.stringify(this.state))
    this.listeners.forEach((l) => l())
    return ok
  }
  private get person() {
    return this.state.identifier ? FAKE_PEOPLE[this.state.identifier] : undefined
  }
  private factors = (list: string[] = []) => list.map((strategy) => ({ strategy }))

  get status() {
    return this.state.status
  }
  get identifier() {
    return this.state.identifier
  }
  get supportedFirstFactors() {
    return this.factors(this.person?.first)
  }
  get supportedSecondFactors() {
    return this.factors(this.person?.second)
  }
  get firstFactorVerification() {
    const { strategy, proved } = this.state
    return { strategy, status: proved ? 'verified' : strategy && 'unverified' }
  }

  create = async ({ identifier }: { identifier: string }) => {
    await this.answer('create')
    const email = identifier.toLowerCase()
    if (email === 'busy@e2e.test') return { error: clerkRefusal('too_many_requests', 429) }
    if (!FAKE_PEOPLE[email]) return { error: clerkRefusal('form_identifier_not_found') }
    return this.set({ ...EMPTY, status: 'needs_first_factor', identifier: email })
  }

  private check(code: string) {
    if (code === FAKE_OLD_CODE) return { error: clerkRefusal('verification_expired') }
    return code === FAKE_CODE ? null : { error: clerkRefusal('form_code_incorrect') }
  }
  private codes(strategy: string, next: () => string) {
    return {
      sendCode: async () => {
        await this.answer(`send ${strategy}`)
        return this.set({ strategy, proved: false })
      },
      verifyCode: async ({ code }: { code: string }) => {
        await this.answer(`verify ${strategy}`)
        return this.check(code) ?? this.set({ proved: true, status: next() })
      },
    }
  }
  private after = () => this.person?.after ?? 'complete'

  emailCode = this.codes('email_code', () => this.after())
  resetPasswordEmailCode = {
    ...this.codes(RESET, () => 'needs_new_password'),
    submitPassword: async (p: { password: string; signOutOfOtherSessions: boolean }) => {
      await this.answer('submit password')
      this.lastSignOutOthers = p.signOutOfOtherSessions
      if (p.password === 'password1') return { error: clerkRefusal('form_password_pwned') }
      if (p.password === 'aaaaaaaa')
        return { error: clerkRefusal('form_password_not_strong_enough') }
      return this.set({ status: this.after() })
    },
  }

  private send = async () => {
    await this.answer('send second')
    return ok
  }
  private second = async ({ code }: { code: string }) => {
    await this.answer('verify second')
    return this.check(code) ?? this.set({ status: 'complete' })
  }
  mfa = {
    sendEmailCode: this.send,
    verifyEmailCode: this.second,
    sendPhoneCode: this.send,
    verifyPhoneCode: this.second,
    verifyTOTP: this.second,
    verifyBackupCode: this.second,
  }

  finalize: SignInAttempt['finalize'] = async ({ navigate }) => {
    await this.answer('finalize')
    await this.signInAs(this.person!.as)
    sessionStorage.removeItem(KEY)
    navigate({ session: {}, decorateUrl: (url) => url })
    return ok
  }
}
