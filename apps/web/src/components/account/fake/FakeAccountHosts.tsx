'use client'

import { useMemo, useState, useSyncExternalStore, type ComponentProps } from 'react'
import { AccountPanel } from '../AccountPanel'
import { DeleteAccount, ProblemActions } from '../DeleteAccount'
import type { AccountHooks } from '../ports'
import { FakeAccount, fakeState } from './fake-account'

/** The account screens over a stand-in for Clerk. What it tells the server is a 404 outside of tests. */
function useFake(): AccountHooks {
  const [fake] = useState(
    () =>
      new FakeAccount(
        fakeState('player@e2e.test'),
        async (values) => {
          await fetch(`/api/test-auth/account?${new URLSearchParams(values)}`, { method: 'POST' })
        },
        (path) => window.location.assign(path),
      ),
  )
  return useMemo(
    () => ({
      useAccount: () => ({
        account: useSyncExternalStore(fake.subscribe, fake.snapshot, () => null),
        port: fake,
      }),
    }),
    [fake],
  )
}

type Without<T> = Omit<T, 'hooks'>
export const FakeAccountPanel = (p: Without<ComponentProps<typeof AccountPanel>>) => (
  <AccountPanel {...p} hooks={useFake()} />
)
export const FakeDeleteAccount = (p: Without<ComponentProps<typeof DeleteAccount>>) => (
  <DeleteAccount {...p} hooks={useFake()} />
)
export const FakeProblemActions = (p: Without<ComponentProps<typeof ProblemActions>>) => (
  <ProblemActions {...p} hooks={useFake()} />
)
