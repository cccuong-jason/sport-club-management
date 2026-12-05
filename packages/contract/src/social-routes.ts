import { Problem } from './common'
import { SocialPlatformParams, SocialSourceList, SocialSourceView } from './social'
import type { RouteDef } from './routes'

const p = (description: string) => ({ description, schema: Problem })
const tokenProblems = {
  401: p('Missing or unknown internal token (`unauthenticated`)'),
  403: p('Token lacks the operator role (`forbidden`)'),
  500: p('Unexpected error'),
}

/** Owner controls of the social sources (ADR 0033). Operator token only. Spread into `routes`. */
export const socialRoutes = {
  listSocialSources: {
    method: 'get',
    path: '/internal/social/sources',
    operationId: 'listSocialSources',
    summary: 'Each social platform: active, halted (with the reason) or paused, and usage today',
    tags: ['internal', 'social'],
    auth: 'operator',
    responses: { 200: { description: 'Platforms', schema: SocialSourceList }, ...tokenProblems },
  },
  pauseSocialSource: {
    method: 'post',
    path: '/internal/social/sources/{platform}/pause',
    operationId: 'pauseSocialSource',
    summary: 'Stop crawling one platform until resumed (kill switch in the database)',
    tags: ['internal', 'social'],
    auth: 'operator',
    params: SocialPlatformParams,
    responses: {
      200: { description: 'The platform', schema: SocialSourceView },
      400: p('Unknown platform (`validation_failed`)'),
      ...tokenProblems,
    },
  },
  resumeSocialSource: {
    method: 'post',
    path: '/internal/social/sources/{platform}/resume',
    operationId: 'resumeSocialSource',
    summary: 'Resume a halted or paused platform (after the owner cleared any checkpoint)',
    tags: ['internal', 'social'],
    auth: 'operator',
    params: SocialPlatformParams,
    responses: {
      200: { description: 'The platform', schema: SocialSourceView },
      400: p('Unknown platform (`validation_failed`)'),
      ...tokenProblems,
    },
  },
} satisfies Record<string, RouteDef>
