/*
 * What the account screens use of Clerk, no more. Clerk's own objects fit these types as they are
 * (`clerk-hooks.ts`, checked by the compiler), and so does the fake of the tests (`fake/`).
 */

type Answer = Promise<{ error: unknown }>
type CodeSteps = {
  sendCode: () => Answer
  verifyCode: (p: { code: string }) => Answer
}

/** Clerk's sign-in attempt. It lives at Clerk, so it is still there after a reload. */
export type SignInAttempt = {
  readonly status: string | null
  readonly identifier: string | null
  readonly supportedFirstFactors: readonly { strategy: string }[]
  readonly supportedSecondFactors: readonly { strategy: string }[]
  readonly firstFactorVerification: { strategy: string | null; status: string | null }
  create: (p: { identifier: string }) => Answer
  resetPasswordEmailCode: CodeSteps & {
    submitPassword: (p: { password: string; signOutOfOtherSessions: boolean }) => Answer
  }
  emailCode: CodeSteps
  mfa: {
    sendEmailCode: () => Answer
    verifyEmailCode: (p: { code: string }) => Answer
    sendPhoneCode: () => Answer
    verifyPhoneCode: (p: { code: string }) => Answer
    verifyTOTP: (p: { code: string }) => Answer
    verifyBackupCode: (p: { code: string }) => Answer
  }
  finalize: (p: {
    navigate: (p: {
      session: { currentTask?: unknown }
      decorateUrl: (url: string) => string
    }) => void
  }) => Answer
}

export type SignInHooks = {
  useSignIn: () => { signIn: SignInAttempt }
  useAuth: () => { isLoaded: boolean; isSignedIn: boolean | undefined }
}

export type EmailAddress = { id: string; address: string; verified: boolean; fromGoogle: boolean }
/** The person as their own account page needs them. */
export type Account = {
  primary: EmailAddress | null
  /** Verified ones first asked for here, and ones still waiting for their code. */
  others: EmailAddress[]
  hasPassword: boolean
  google: { id: string; address: string } | null
  /** The last try to connect Google ended with this code. */
  googleProblem: string | null
}
export type Device = {
  id: string
  current: boolean
  browser: string | null
  system: string | null
  mobile: boolean
  place: string | null
  seenAt: Date
}
/** A way to prove who one is, again. */
export type ProofWay = 'password' | 'email_code' | 'totp' | 'phone_code' | 'backup_code'
/** `ways` empty and not `done`: nothing this app can ask for. */
export type Proof = { done: boolean; ways: ProofWay[]; second: boolean }
type Told<T> = Promise<{ error: unknown } & Partial<T>>

export type AccountPort = {
  addEmail: (address: string) => Told<{ id: string }>
  sendEmailCode: (id: string) => Answer
  verifyEmail: (id: string, code: string) => Answer
  makePrimary: (id: string) => Answer
  removeEmail: (id: string) => Answer
  setPassword: (p: { current?: string; next: string }) => Answer
  /** Leaves for Google and comes back to `path`. */
  connectGoogle: (path: string) => Answer
  disconnectGoogle: () => Answer
  devices: () => Told<{ devices: Device[] }>
  endDevice: (id: string) => Answer
  proof: {
    start: () => Told<{ proof: Proof }>
    send: (way: ProofWay) => Answer
    give: (way: ProofWay, value: string) => Told<{ proof: Proof }>
  }
  signOut: (path: string) => Promise<void>
}

export type AccountHooks = {
  /** `account` is null while the provider loads. */
  useAccount: () => { account: Account | null; port: AccountPort }
}
