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
