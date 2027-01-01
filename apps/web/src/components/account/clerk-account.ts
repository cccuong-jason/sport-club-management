import { useClerk } from '@clerk/nextjs'
import { useEffect, useMemo, useState } from 'react'
import { endPush } from '@/components/notifications/end-push'
import type { Account, AccountHooks, AccountPort, Device, Proof, ProofWay } from './ports'

/*
 * Clerk behind the account page's ports, over `useClerk` only (see clerk-hooks.ts). A call that needs a fresh proof of
 * who is asking comes back with Clerk's `session_reverification_required`; the page asks and tries again.
 */

type Clerk = ReturnType<typeof useClerk>
type User = NonNullable<Clerk['user']>
type Verification = Awaited<ReturnType<NonNullable<Clerk['session']>['startVerification']>>

async function told<T extends object>(
  call: () => Promise<T | void>,
): Promise<{ error: unknown } & Partial<T>> {
  try {
    return { error: null, ...((await call()) as T) }
  } catch (error) {
    return { error: error ?? new Error('unknown') } as { error: unknown } & Partial<T>
  }
}

function accountOf(user: User): Account {
  const emails = user.emailAddresses.map((e) => ({
    id: e.id,
    address: e.emailAddress,
    verified: e.verification.status === 'verified',
    fromGoogle: e.linkedTo.length > 0,
  }))
  const google = user.externalAccounts.filter((a) => a.provider === 'google')
  const connected = google.find((a) => a.verification?.status === 'verified')
  const failed = google.find((a) => a.verification?.error)
  return {
    primary: emails.find((e) => e.id === user.primaryEmailAddressId) ?? null,
    others: emails.filter((e) => e.id !== user.primaryEmailAddressId),
    hasPassword: user.passwordEnabled,
    google: connected ? { id: connected.id, address: connected.emailAddress } : null,
    googleProblem: connected ? null : (failed?.verification?.error?.code ?? null),
  }
}

const FIRST: ProofWay[] = ['password', 'email_code']
const SECOND: ProofWay[] = ['totp', 'phone_code', 'backup_code']
function proofOf(v: Verification): Proof {
  const second = v.status === 'needs_second_factor'
  const offered = (second ? v.supportedSecondFactors : v.supportedFirstFactors) ?? []
  return {
    done: v.status === 'complete',
    second,
    ways: (second ? SECOND : FIRST).filter((w) => offered.some((f) => f.strategy === w)),
  }
}

function portOf(clerk: Clerk): AccountPort {
  const gone = (what: string) => Object.assign(new Error(what), { code: 'resource_not_found' })
  const user = () => {
    if (!clerk.user) throw gone('no user')
    return clerk.user
  }
  const session = () => {
    if (!clerk.session) throw gone('no session')
    return clerk.session
  }
  const email = (id: string) => {
    const found = user().emailAddresses.find((e) => e.id === id)
    if (!found) throw gone('no such address')
    return found
  }
  const reload = async () => {
    await user().reload()
  }
  let verification: Verification | null = null
  /** The next request to our server must carry the proof, so the session's token is renewed at once. */
  const proved = async (v: Verification) => {
    verification = v
    const proof = proofOf(v)
    if (proof.done) await session().getToken({ skipCache: true })
    return { proof }
  }

  return {
    addEmail: (address) =>
      told(async () => {
        const { id } = await user().createEmailAddress({ email: address })
        await reload()
        return { id }
      }),
    sendEmailCode: (id) =>
      told(async () => {
        await email(id).prepareVerification({ strategy: 'email_code' })
      }),
    verifyEmail: (id, code) =>
      told(async () => {
        await email(id).attemptVerification({ code })
        await reload()
      }),
    makePrimary: (id) =>
      told(async () => {
        await user().update({ primaryEmailAddressId: id })
      }),
    removeEmail: (id) =>
      told(async () => {
        await email(id).destroy()
        await reload()
      }),
    setPassword: ({ current, next }) =>
      told(async () => {
        await user().updatePassword({
          newPassword: next,
          signOutOfOtherSessions: true,
          ...(current === undefined ? {} : { currentPassword: current }),
        })
      }),
    connectGoogle: (path) =>
      told(async () => {
        const redirectUrl = new URL(path, window.location.origin).toString()
        const waiting = user().externalAccounts.find(
          (a) => a.provider === 'google' && a.verification?.status !== 'verified',
        )
        const account = waiting
          ? await waiting.reauthorize({ redirectUrl })
          : await user().createExternalAccount({ strategy: 'oauth_google', redirectUrl })
        const to = account.verification?.externalVerificationRedirectURL
        if (!to) throw gone('no way to Google')
        window.location.assign(to.toString())
      }),
    disconnectGoogle: () =>
      told(async () => {
        for (const a of user().externalAccounts.filter((x) => x.provider === 'google'))
          await a.destroy()
        await reload()
      }),
    devices: () =>
      told(async () => {
        const current = session().id
        const devices = (await user().getSessions())
          .filter((s) => s.status === 'active')
          .map((s): Device => {
            const a = s.latestActivity
            return {
              id: s.id,
              current: s.id === current,
              browser: a.browserName ?? null,
              system: a.deviceType ?? null,
              mobile: a.isMobile ?? false,
              place: [a.city, a.country].filter(Boolean).join(', ') || null,
              seenAt: s.lastActiveAt,
            }
          })
        return { devices }
      }),
    endDevice: (id) =>
      told(async () => {
        await (await user().getSessions()).find((s) => s.id === id)?.revoke()
      }),
    proof: {
      start: () =>
        told(async () => proved(await session().startVerification({ level: 'multi_factor' }))),
      send: (way) =>
        told(async () => {
          if (way === 'email_code') {
            const all = verification?.supportedFirstFactors ?? []
            const mine = all.filter((f) => f.strategy === 'email_code')
            const f =
              mine.find((x) => x.emailAddressId === clerk.user?.primaryEmailAddressId) ?? mine[0]
            if (!f) throw gone('no code by email')
            await session().prepareFirstFactorVerification({
              strategy: 'email_code',
              emailAddressId: f.emailAddressId,
            })
          } else if (way === 'phone_code') {
            const f = verification?.supportedSecondFactors?.find((x) => x.strategy === 'phone_code')
            if (!f || !('phoneNumberId' in f)) throw gone('no code by phone')
            await session().prepareSecondFactorVerification({
              strategy: 'phone_code',
              phoneNumberId: f.phoneNumberId,
            })
          }
        }),
      give: (way, value) =>
        told(async () => {
          const s = session()
          return proved(
            way === 'password'
              ? await s.attemptFirstFactorVerification({ strategy: way, password: value })
              : way === 'email_code'
                ? await s.attemptFirstFactorVerification({ strategy: way, code: value })
                : await s.attemptSecondFactorVerification({ strategy: way, code: value }),
          )
        }),
    },
    signOut: async (path) => {
      await endPush()
      await clerk.signOut({ redirectUrl: path })
    },
  }
}

export const clerkAccount: AccountHooks = {
  useAccount() {
    const clerk = useClerk()
    const [account, setAccount] = useState<Account | null>(null)
    useEffect(
      () => clerk.addListener(({ user }) => setAccount(user ? accountOf(user) : null)),
      [clerk],
    )
    return { account, port: useMemo(() => portOf(clerk), [clerk]) }
  },
}
