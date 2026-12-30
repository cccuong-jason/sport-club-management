import { useClerk } from '@clerk/nextjs'
import { useEffect, useMemo, useState } from 'react'
import type { SignInAttempt, SignInHooks } from './ports'

/*
 * Clerk behind the ports. Only `useClerk`, which every page has already, and the documented resources of the
 * object it gives: each further hook of Clerk's would be added to the JavaScript of every page (ADR 0069).
 */

type Clerk = ReturnType<typeof useClerk>
type Resource = NonNullable<Clerk['client']>['signIn']

const missing = () => {
  throw Object.assign(new Error('no such way to verify'), { code: 'factor_not_found' })
}

function attemptOf(clerk: Clerk): SignInAttempt {
  // A finished attempt is gone from Clerk's client in the very answer that finishes it, so its end is
  // read from that answer. Before that, from the client: it has the attempt after a reload too.
  let finished: Resource | null = null
  const peek = () => finished ?? clerk.client?.signIn
  const now = () => {
    const signIn = peek()
    if (!signIn) throw Object.assign(new Error('Clerk is not loaded'), { code: 'network_error' })
    return signIn
  }
  /** Clerk's resources throw; the ports answer. */
  async function answered(call: () => Promise<Resource | void>): Promise<{ error: unknown }> {
    try {
      const signIn = await call()
      if (signIn) finished = signIn.status === 'complete' ? signIn : null
      return { error: null }
    } catch (error) {
      return { error: error ?? new Error('unknown') }
    }
  }
  const first = (strategy: 'email_code' | 'reset_password_email_code') => ({
    sendCode: () =>
      answered(async () => {
        const factor = now().supportedFirstFactors?.find((f) => f.strategy === strategy)
        if (!factor || !('emailAddressId' in factor)) return missing()
        return now().prepareFirstFactor({ strategy, emailAddressId: factor.emailAddressId })
      }),
    verifyCode: ({ code }: { code: string }) =>
      answered(() => now().attemptFirstFactor({ strategy, code })),
  })
  const second =
    (strategy: 'email_code' | 'phone_code' | 'totp' | 'backup_code') =>
    ({ code }: { code: string }) =>
      answered(() => now().attemptSecondFactor({ strategy, code }))

  return {
    get status() {
      return peek()?.status ?? null
    },
    get identifier() {
      return peek()?.identifier ?? null
    },
    get supportedFirstFactors() {
      return peek()?.supportedFirstFactors ?? []
    },
    get supportedSecondFactors() {
      return peek()?.supportedSecondFactors ?? []
    },
    get firstFactorVerification() {
      const v = peek()?.firstFactorVerification
      return { strategy: v?.strategy ?? null, status: v?.status ?? null }
    },
    create: ({ identifier }) => {
      finished = null
      return answered(() => now().create({ identifier }))
    },
    resetPasswordEmailCode: {
      ...first('reset_password_email_code'),
      submitPassword: (p) => answered(() => now().resetPassword(p)),
    },
    emailCode: first('email_code'),
    mfa: {
      sendEmailCode: () =>
        answered(async () => {
          const factor = now().supportedSecondFactors?.find((f) => f.strategy === 'email_code')
          if (!factor || !('emailAddressId' in factor)) return missing()
          return now().prepareSecondFactor({
            strategy: 'email_code',
            emailAddressId: factor.emailAddressId,
          })
        }),
      sendPhoneCode: () =>
        answered(async () => {
          const factor = now().supportedSecondFactors?.find((f) => f.strategy === 'phone_code')
          if (!factor || !('phoneNumberId' in factor)) return missing()
          return now().prepareSecondFactor({
            strategy: 'phone_code',
            phoneNumberId: factor.phoneNumberId,
          })
        }),
      verifyEmailCode: second('email_code'),
      verifyPhoneCode: second('phone_code'),
      verifyTOTP: second('totp'),
      verifyBackupCode: second('backup_code'),
    },
    finalize: ({ navigate }) =>
      answered(() => clerk.setActive({ session: now().createdSessionId, navigate })),
  }
}

export const clerkSignIn: SignInHooks = {
  useSignIn() {
    const clerk = useClerk()
    return { signIn: useMemo(() => attemptOf(clerk), [clerk]) }
  },
  useAuth() {
    const clerk = useClerk()
    const [auth, setAuth] = useState({ isLoaded: false, isSignedIn: false })
    useEffect(
      () =>
        clerk.addListener(({ client, session }) => {
          if (client) setAuth({ isLoaded: true, isSignedIn: session?.status === 'active' })
        }),
      [clerk],
    )
    return auth
  },
}
