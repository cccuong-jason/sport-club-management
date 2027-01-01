'use client'

import dynamic from 'next/dynamic'
import type { ComponentProps } from 'react'
import { clerkSignIn } from './clerk-hooks'
import { ForgotPassword } from './ForgotPassword'

type Props = Omit<ComponentProps<typeof ForgotPassword>, 'hooks'>

export function ClerkForgotPassword(props: Props) {
  return <ForgotPassword {...props} hooks={clerkSignIn} />
}

/** The tests' stand-in for Clerk, in a chunk of its own: the server renders this only with test sign-in on. */
export const FakeForgotPassword = dynamic<Props>(() =>
  import(/* webpackChunkName: "fake" */ './fake/FakeForgotPassword').then(
    (m) => m.FakeForgotPassword,
  ),
)
