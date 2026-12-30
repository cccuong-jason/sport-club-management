import { z } from 'zod'
import { Id, Problem } from './common'
import type { RouteDef } from './routes'

/*
 * The signed-in caller (ADR 0041). The first API call with a valid Clerk session token
 * creates the user (sign-up through the API), so the Zalo Mini App and the Expo app do
 * not need the web first. Concurrent first calls create one user.
 */

export const MeView = z.object({
  id: Id,
  name: z.string(),
  /** The caller's own address (never shown to others). */
  email: z.string(),
  phoneNumber: z.string().nullable(),
  phoneVerified: z.boolean(),
})
export type MeView = z.input<typeof MeView>

/** Specific codes of sign-up refusals. */
export const SignUpProblemCode = z.enum([
  /** The identity has no verified primary email address (403). */
  'identity_email_unverified',
  /** The email belongs to another account already (409). */
  'identity_email_conflict',
  /** The identity provider could not be reached (503). */
  'identity_provider_unavailable',
  /** The person has deleted this account; its session ends within a minute (403, ADR 0069). */
  'account_deleted',
])
export type SignUpProblemCode = z.infer<typeof SignUpProblemCode>

const problem = (description: string) => ({ description, schema: Problem })

export const meRoutes = {
  getMe: {
    method: 'get',
    path: '/v1/me',
    operationId: 'getMe',
    summary: 'The caller; the first call with a new Clerk identity creates the user',
    tags: ['me'],
    auth: 'user',
    responses: {
      200: { description: 'The caller', schema: MeView },
      401: problem('Not signed in (`unauthenticated`)'),
      403: problem(
        'No verified email on the identity (`identity_email_unverified`), or an account that was deleted (`account_deleted`)',
      ),
      409: problem('Email linked to another account (`identity_email_conflict`)'),
      503: problem('Identity provider unreachable (`identity_provider_unavailable`)'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
