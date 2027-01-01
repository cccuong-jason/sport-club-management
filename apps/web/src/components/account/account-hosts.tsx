'use client'

import dynamic from 'next/dynamic'
import type { ComponentProps } from 'react'
import { AccountPanel } from './AccountPanel'
import { clerkAccount } from './clerk-account'

type Panel = Omit<ComponentProps<typeof AccountPanel>, 'hooks'>

export const ClerkAccountPanel = (p: Panel) => <AccountPanel {...p} hooks={clerkAccount} />

/** Push on this device, in the chunk of the bell's list. */
export const PushPanel = dynamic(
  () => import(/* webpackChunkName: "notifications" */ '@/components/notifications/PushPanel'),
)

/* The tests' stand-in for Clerk, in a chunk of its own: rendered only with test sign-in on. */
// One chunk for all stand-ins: every late chunk is listed in the runtime that each page loads.
const fake = () => import(/* webpackChunkName: "fake" */ './fake/FakeAccountHosts')
export const FakeAccountPanel = dynamic<Panel>(() => fake().then((m) => m.FakeAccountPanel))
