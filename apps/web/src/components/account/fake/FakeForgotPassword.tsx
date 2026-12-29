'use client'

import { useState, useSyncExternalStore, type ComponentProps } from 'react'
import { ForgotPassword } from '../ForgotPassword'
import type { SignInHooks } from '../ports'
import { FakeSignIn } from './fake-sign-in'

/** The forgotten password over a stand-in for Clerk. Signs in through the tests' own sign-in, which is a 404 elsewhere. */
export function FakeForgotPassword(props: Omit<ComponentProps<typeof ForgotPassword>, 'hooks'>) {
  const [hooks] = useState<SignInHooks>(() => {
    const signIn = new FakeSignIn(async (as) => {
      await fetch(`/api/test-auth?as=${as}`, { redirect: 'manual' })
    }, 60)
    return {
      useSignIn: () => {
        useSyncExternalStore(signIn.subscribe, signIn.snapshot, signIn.snapshot)
        return { signIn }
      },
      useAuth: () => ({ isLoaded: true, isSignedIn: false }),
    }
  })
  return <ForgotPassword {...props} hooks={hooks} />
}
