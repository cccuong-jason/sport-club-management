import 'server-only'
import { cookies } from 'next/headers'
import { isClerkConfigured } from '@/lib/clerk-env'
import { readTestValue, TEST_AUTH_COOKIE, verifyTestSession } from './test-auth'

/** A person as the identity provider knows them. */
export type ProviderUser = {
  /** The primary address, and only if the provider has seen that the person controls it. */
  email: string | null
  name: string
}

/**
 * The identity provider, seen from the server: who is asking, their address, whether they have just proved
 * who they are, and the end of their account there. Clerk, or the tests' own sign-in.
 */
export type IdentityProvider = {
  /** The provider's id of the signed-in person. */
  currentId: () => Promise<string | null>
  /** Null when the provider has no such person (any more). Throws when it cannot answer. */
  load: (id: string) => Promise<ProviderUser | null>
  /** One more address of this person, if they have verified it. */
  verifiedEmail: (id: string, emailId: string) => Promise<string | null>
  /** Whether this session has shown its password or a code in the last ten minutes. */
  recentlyVerified: () => Promise<boolean>
  /** Done as well when the person is already gone. */
  remove: (id: string) => Promise<void>
}

const isGone = (e: unknown) =>
  typeof e === 'object' && e !== null && 'status' in e && e.status === 404

const clerk: IdentityProvider = {
  async currentId() {
    const { auth } = await import('@clerk/nextjs/server')
    return (await auth()).userId
  },
  async load(id) {
    const user = await clerkUser(id)
    if (!user) return null
    const primary = user.primaryEmailAddress
    const email = primary?.verification?.status === 'verified' ? primary.emailAddress : null
    return {
      email,
      name:
        `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || email?.split('@')[0] || 'Player',
    }
  },
  async verifiedEmail(id, emailId) {
    const found = (await clerkUser(id))?.emailAddresses.find((e) => e.id === emailId)
    return found?.verification?.status === 'verified' ? found.emailAddress : null
  },
  async recentlyVerified() {
    const { auth } = await import('@clerk/nextjs/server')
    return (await auth()).has({ reverification: 'strict_mfa' })
  },
  async remove(id) {
    const { clerkClient } = await import('@clerk/nextjs/server')
    try {
      await (await clerkClient()).users.deleteUser(id)
    } catch (e) {
      if (!isGone(e)) throw e
    }
  },
}

/** Read by id each time: `currentUser()` would answer from a cache after a change. */
async function clerkUser(id: string) {
  const { clerkClient } = await import('@clerk/nextjs/server')
  try {
    return await (await clerkClient()).users.getUser(id)
  } catch (e) {
    if (isGone(e)) return null
    throw e
  }
}

/** Test sign-in: what Clerk would say stands in signed cookies (`/api/test-auth/account`). */
const test: IdentityProvider = {
  currentId: async () => verifyTestSession((await cookies()).get(TEST_AUTH_COOKIE)?.value),
  async load() {
    const email = await readTestValue('email')
    return email ? { email, name: email.split('@')[0]! } : null
  },
  verifiedEmail: () => readTestValue('new_email'),
  recentlyVerified: async () => (await readTestValue('verified')) === 'yes',
  async remove() {
    if ((await readTestValue('remove')) === 'fails') throw new Error('test: provider is down')
  },
}

export const identityProvider = (): IdentityProvider => (isClerkConfigured() ? clerk : test)
