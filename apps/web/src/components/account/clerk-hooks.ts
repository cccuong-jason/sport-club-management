import { useClerk } from '@clerk/nextjs'
import { useEffect, useMemo, useState } from 'react'
import type { SignInAttempt, SignInHooks } from './ports'

/*
 * Clerk behind the ports. Only `useClerk`, which every page has already, and the documented resources of the
 * object it gives: each further hook of Clerk's would be added to the JavaScript of every page (ADR 0069).
 */

type Clerk = ReturnType<typeof useClerk>

/** Clerk's resources throw; the ports answer. */
async function answered(call: () => Promise<unknown>): Promise<{ error: unknown }> {
  try {
    await call()
    return { error: null }
  } catch (error) {
    return { error: error ?? new Error('unknown') }
  }
}
const missing = () => {
  throw Object.assign(new Error('no such way to verify'), { code: 'factor_not_found' })
}

function attemptOf(clerk: Clerk): SignInAttempt {
  // Read each time: Clerk replaces the attempt when a new one starts.
  const now = () => {
    const signIn = clerk.client?.signIn
    if (!signIn) throw Object.assign(new Error('Clerk is not loaded'), { code: 'network_error' })
    return signIn
  }
  const first = (strategy: 'email_code' | 'reset_password_email_code') => ({
    sendCode: () =>
      answered(async () => {
        const factor = now().supportedFirstFactors?.find((f) => f.strategy === strategy)
        if (!factor || !('emailAddressId' in factor)) return missing()
        await now().prepareFirstFactor({ strategy, emailAddressId: factor.emailAddressId })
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
      return clerk.client?.signIn.status ?? null
    },
    get identifier() {
      return clerk.client?.signIn.identifier ?? null
    },
    get supportedFirstFactors() {
      return clerk.client?.signIn.supportedFirstFactors ?? []
    },
    get supportedSecondFactors() {
      return clerk.client?.signIn.supportedSecondFactors ?? []
    },
    get firstFactorVerification() {
      const v = clerk.client?.signIn.firstFactorVerification
      return { strategy: v?.strategy ?? null, status: v?.status ?? null }
    },
    create: ({ identifier }) => answered(() => now().create({ identifier })),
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
          await now().prepareSecondFactor({
            strategy: 'email_code',
            emailAddressId: factor.emailAddressId,
          })
        }),
      sendPhoneCode: () =>
        answered(async () => {
          const factor = now().supportedSecondFactors?.find((f) => f.strategy === 'phone_code')
          if (!factor || !('phoneNumberId' in factor)) return missing()
          await now().prepareSecondFactor({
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
