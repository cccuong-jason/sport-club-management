'use client'

import dynamic from 'next/dynamic'
import type { ComponentProps } from 'react'
import { AccountPanel } from './AccountPanel'
import { clerkAccount } from './clerk-account'
import { DeleteAccount, ProblemActions } from './DeleteAccount'

type Panel = Omit<ComponentProps<typeof AccountPanel>, 'hooks'>
type Delete = Omit<ComponentProps<typeof DeleteAccount>, 'hooks'>
type Problem = Omit<ComponentProps<typeof ProblemActions>, 'hooks'>

export const ClerkAccountPanel = (p: Panel) => <AccountPanel {...p} hooks={clerkAccount} />
export const ClerkDeleteAccount = (p: Delete) => <DeleteAccount {...p} hooks={clerkAccount} />
export const ClerkProblemActions = (p: Problem) => <ProblemActions {...p} hooks={clerkAccount} />

/* The tests' stand-in for Clerk, in a chunk of its own: rendered only with test sign-in on. */
const fake = () => import('./fake/FakeAccountHosts')
export const FakeAccountPanel = dynamic<Panel>(() => fake().then((m) => m.FakeAccountPanel))
export const FakeDeleteAccount = dynamic<Delete>(() => fake().then((m) => m.FakeDeleteAccount))
export const FakeProblemActions = dynamic<Problem>(() => fake().then((m) => m.FakeProblemActions))
