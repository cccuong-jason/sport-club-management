import { getUserIdByClerkId, type Database } from '@scm/core'

/** Who is calling, once their bearer token is verified. */
export type Caller = { userId: string }

/** Turns an Authorization header into a caller, or null when it proves nothing. */
export interface Authenticator {
  authenticate(authorization: string | undefined): Promise<Caller | null>
}

/** No identity provider configured: every authenticated route answers 401. */
export const disabledAuthenticator: Authenticator = { authenticate: async () => null }

function bearer(authorization: string | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')
  return m ? m[1]! : null
}

/**
 * Clerk session tokens (the mobile clients sign in with Clerk, like the web).
 * The token's subject is the Clerk user id; it maps to our user created at
 * first sign-in. Unknown or invalid tokens are simply unauthenticated.
 */
export function clerkAuthenticator(
  db: Database,
  opts: { secretKey: string; authorizedParties?: string[] },
): Authenticator {
  return {
    async authenticate(authorization) {
      const token = bearer(authorization)
      if (!token) return null
      try {
        const { verifyToken } = await import('@clerk/backend')
        const payload = await verifyToken(token, {
          secretKey: opts.secretKey,
          authorizedParties: opts.authorizedParties,
        })
        const userId = payload.sub ? await getUserIdByClerkId(db, payload.sub) : null
        return userId ? { userId } : null
      } catch {
        return null
      }
    },
  }
}
