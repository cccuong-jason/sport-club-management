'use client'

import dynamic from 'next/dynamic'
import type { ComponentProps } from 'react'
import { clerkAccount } from './clerk-account'
import { DeleteAccount, ProblemActions } from './DeleteAccount'

/* Apart from the account page's own (`account-hosts`): neither loads what only the other shows. */

type Delete = Omit<ComponentProps<typeof DeleteAccount>, 'hooks'>
type Problem = Omit<ComponentProps<typeof ProblemActions>, 'hooks'>

export const ClerkDeleteAccount = (p: Delete) => <DeleteAccount {...p} hooks={clerkAccount} />
export const ClerkProblemActions = (p: Problem) => <ProblemActions {...p} hooks={clerkAccount} />

/* The tests' stand-in for Clerk, in a chunk of its own: rendered only with test sign-in on. */
// One chunk for all stand-ins: every late chunk is listed in the runtime that each page loads.
const fake = () => import(/* webpackChunkName: "fake" */ './fake/FakeAccountHosts')
export const FakeDeleteAccount = dynamic<Delete>(() => fake().then((m) => m.FakeDeleteAccount))
export const FakeProblemActions = dynamic<Problem>(() => fake().then((m) => m.FakeProblemActions))
