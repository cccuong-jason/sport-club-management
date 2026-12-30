import { getUserIdByClerkId, upsertUserFromIdentity, type Database } from '@scm/core'
import { HttpProblem } from './problem'

/** Who is calling, once their bearer token is verified. */
export type Caller = { userId: string }

/**
 * Turns an Authorization header into a caller, or null when it proves nothing. May throw
 * an HttpProblem when a valid identity cannot be signed up (ADR 0041).
 */
export interface Authenticator {
  authenticate(authorization: string | undefined): Promise<Caller | null>
}

/** No identity provider configured: every authenticated route answers 401. */
export const disabledAuthenticator: Authenticator = { authenticate: async () => null }

/** A person as the identity provider knows them. */
export type Identity = {
  clerkId: string
  email: string | null
  /** The provider confirmed the person controls the address. */
  emailVerified: boolean
  name: string
}

/** Looks a person up at the identity provider; null when they do not exist (any more). */
export interface IdentityDirectory {
  lookup(clerkId: string): Promise<Identity | null>
}

/** Thrown by a directory when the provider cannot answer (network, 5xx, rate limit). */
export class IdentityProviderUnavailable extends Error {
  constructor(cause?: unknown) {
    super('Identity provider unavailable', { cause })
    this.name = 'IdentityProviderUnavailable'
  }
}

/** Clerk's Backend API. Never logs the secret or the person's data. */
export function clerkIdentityDirectory(secretKey: string): IdentityDirectory {
  return {
    async lookup(clerkId) {
      const { createClerkClient } = await import('@clerk/backend')
      const clerk = createClerkClient({ secretKey })
      let user: Awaited<ReturnType<typeof clerk.users.getUser>>
      try {
        user = await clerk.users.getUser(clerkId)
      } catch (e) {
        const status =
          e && typeof e === 'object' && 'status' in e ? (e as { status: unknown }).status : null
        if (status === 404) return null
        throw new IdentityProviderUnavailable(e)
      }
      const primary = user.primaryEmailAddress
      const email = primary?.emailAddress ?? null
      return {
        clerkId,
        email,
        emailVerified: primary?.verification?.status === 'verified',
        name: user.fullName?.trim() || user.username?.trim() || email?.split('@')[0] || 'Player',
      }
    },
  }
}

function bearer(authorization: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')
  return m ? m[1]! : null
}

/** Verifies a session token and returns its subject (the Clerk user id), or null. */
export type TokenVerifier = (token: string) => Promise<string | null>

/** The origins of CLERK_AUTHORIZED_PARTIES: comma-separated, spaces around them ignored. */
export function parseAuthorizedParties(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Whether a verified token may be used, by its `azp` claim: the web origin it was made for (ADR 0072). A native
 * app has no origin, so its tokens have no such claim and pass; a claim that is there must be on the list, whatever
 * it holds. Without a list nothing is checked.
 *
 * Only for a token from an Authorization header, which a page has to add itself. A session cookie is sent by
 * the browser on its own, and needs the strict rule of `verifyToken({ authorizedParties })`.
 */
export function bearerPartyAllowed(
  payload: object,
  authorizedParties: readonly string[] | undefined,
): boolean {
  if (!authorizedParties?.length) return true
  if (!('azp' in payload)) return true
  return typeof payload.azp === 'string' && authorizedParties.includes(payload.azp)
}

/** For bearer tokens only: see bearerPartyAllowed. */
export function clerkTokenVerifier(opts: {
  secretKey: string
  authorizedParties?: string[]
}): TokenVerifier {
  return async (token) => {
    try {
      const { verifyToken } = await import('@clerk/backend')
      // Not `authorizedParties`: with a list, Clerk refuses every token without the claim.
      const payload = await verifyToken(token, { secretKey: opts.secretKey })
      if (!bearerPartyAllowed(payload, opts.authorizedParties)) return null
      return payload.sub || null
    } catch {
      return null
    }
  }
}

const MAX_NAME = 100

/**
 * Session tokens (the mobile clients sign in with Clerk, like the web). The token's subject
 * is the Clerk user id. A subject we do not know yet is signed up on this first call
 * (ADR 0041): the directory gives the person's verified email and name, and the user row
 * is created or linked (a member an admin pre-created by email). Calls racing for the
 * same new subject share one sign-up in this process, and the upsert is idempotent across
 * processes, so concurrent first calls create one user. Invalid tokens are simply
 * unauthenticated; sign-up refusals are problems with a code.
 */
export function sessionAuthenticator(
  db: Database,
  opts: { verify: TokenVerifier; directory?: IdentityDirectory },
): Authenticator {
  const inflight = new Map<string, Promise<Caller | null>>()

  async function signUp(clerkId: string): Promise<Caller | null> {
    let identity: Identity | null
    try {
      identity = await opts.directory!.lookup(clerkId)
    } catch {
      throw new HttpProblem(
        'unavailable',
        'The identity provider could not be reached',
        undefined,
        'identity_provider_unavailable',
      )
    }
    if (!identity) return null
    if (!identity.email || !identity.emailVerified) {
      throw new HttpProblem(
        'forbidden',
        'A verified email address is required to sign up',
        undefined,
        'identity_email_unverified',
      )
    }
    const { id } = await upsertUserFromIdentity(db, {
      clerkId,
      email: identity.email,
      name: identity.name.slice(0, MAX_NAME),
    })
    return { userId: id }
  }

  return {
    async authenticate(authorization) {
      const token = bearer(authorization)
      if (!token) return null
      const sub = await opts.verify(token)
      if (!sub) return null
      const userId = await getUserIdByClerkId(db, sub)
      if (userId) return { userId }
      if (!opts.directory) return null
      let pending = inflight.get(sub)
      if (!pending) {
        pending = signUp(sub).finally(() => inflight.delete(sub))
        inflight.set(sub, pending)
      }
      return pending
    },
  }
}

/** Clerk session tokens with sign-up on the first call (the production wiring). */
export function clerkAuthenticator(
  db: Database,
  opts: { secretKey: string; authorizedParties?: string[]; signUp?: boolean },
): Authenticator {
  return sessionAuthenticator(db, {
    verify: clerkTokenVerifier(opts),
    directory: opts.signUp === false ? undefined : clerkIdentityDirectory(opts.secretKey),
  })
}
