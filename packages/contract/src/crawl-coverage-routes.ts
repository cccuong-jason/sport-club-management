import { Problem } from './common'
import {
  CoverageQuery,
  CoverageReport,
  CrawlChangeList,
  CrawlChangeQuery,
  SocialTargetList,
  SocialTargetParams,
  SocialTargetView,
} from './crawl-coverage'
import type { RouteDef } from './routes'

/* Crawl coverage, change events and social targets (ADR 0036): operator token only. */

const problem = (description: string) => ({ description, schema: Problem })
const operatorProblems = {
  401: problem('No valid internal token (`unauthenticated`)'),
  403: problem('Operator role required (`forbidden`)'),
  500: problem('Unexpected error'),
}

const switchTarget = (enabled: boolean) =>
  ({
    method: 'post',
    path: `/internal/social/targets/{id}/${enabled ? 'enable' : 'disable'}`,
    operationId: enabled ? 'enableSocialTarget' : 'disableSocialTarget',
    summary: enabled ? 'Switch a social target on' : 'Switch a social target off',
    tags: ['internal'],
    auth: 'operator',
    params: SocialTargetParams,
    responses: {
      200: { description: 'The target', schema: SocialTargetView },
      400: problem('Validation failed (`validation_failed`)'),
      404: problem('Unknown target (`not_found`)'),
      ...operatorProblems,
    },
  }) satisfies RouteDef

export const crawlCoverageRoutes = {
  getCrawlCoverage: {
    method: 'get',
    path: '/internal/crawl/coverage',
    operationId: 'getCrawlCoverage',
    summary: 'Venue coverage per province and per source, from the refreshed projection',
    tags: ['internal'],
    auth: 'operator',
    query: CoverageQuery,
    responses: {
      200: { description: 'Nationwide, or one province', schema: CoverageReport },
      400: problem('Validation failed (`validation_failed`)'),
      ...operatorProblems,
    },
  },
  listCrawlChanges: {
    method: 'get',
    path: '/internal/crawl/changes',
    operationId: 'listCrawlChanges',
    summary: 'Change events found on re-crawls, newest first',
    tags: ['internal'],
    auth: 'operator',
    query: CrawlChangeQuery,
    responses: {
      200: { description: 'One page of events', schema: CrawlChangeList },
      400: problem('Validation failed (`validation_failed`)'),
      ...operatorProblems,
    },
  },
  listSocialTargets: {
    method: 'get',
    path: '/internal/social/targets',
    operationId: 'listSocialTargets',
    summary: 'Social targets in the source registry',
    tags: ['internal'],
    auth: 'operator',
    responses: {
      200: { description: 'Every target', schema: SocialTargetList },
      ...operatorProblems,
    },
  },
  enableSocialTarget: switchTarget(true),
  disableSocialTarget: switchTarget(false),
} satisfies Record<string, RouteDef>
