import { Problem } from './common'
import {
  JudgeBudget,
  JudgeRunList,
  JudgeRunQuery,
  PriorDecisionBody,
  PriorProposalList,
  PriorProposalParams,
  PriorProposalQuery,
  PriorProposalView,
  SourceAccuracyList,
  SourceAccuracyQuery,
  VenueVerdicts,
  VenueVerdictsParams,
  VerdictDistribution,
} from './crawl-verification'
import type { RouteDef } from './routes'

/* Crawl-only verification (ADR 0045): operator token only. */

const problem = (description: string) => ({ description, schema: Problem })
const operatorProblems = {
  401: problem('No valid internal token (`unauthenticated`)'),
  403: problem('Operator role required (`forbidden`)'),
  500: problem('Unexpected error'),
}

const decide = (decision: 'approve' | 'reject') =>
  ({
    method: 'post',
    path: `/internal/crawl/verification/prior-proposals/{id}/${decision}`,
    operationId: decision === 'approve' ? 'approvePriorProposal' : 'rejectPriorProposal',
    summary:
      decision === 'approve'
        ? 'Apply a proposed source prior (the next recompute uses it)'
        : 'Reject a proposed source prior',
    tags: ['internal'],
    auth: 'operator',
    params: PriorProposalParams,
    body: PriorDecisionBody,
    responses: {
      200: { description: 'The decided proposal', schema: PriorProposalView },
      400: problem('Validation failed (`validation_failed`)'),
      404: problem('Unknown proposal (`proposal_not_found`)'),
      409: problem(
        'Already decided or superseded (`proposal_not_pending`), or the prior in force changed since it was proposed (`proposal_outdated`)',
      ),
      ...operatorProblems,
    },
  }) satisfies RouteDef

export const crawlVerificationRoutes = {
  getVenueVerdicts: {
    method: 'get',
    path: '/internal/crawl/verification/venues/{id}',
    operationId: 'getVenueVerdicts',
    summary: "A venue's per-field corroboration verdicts and the judge's latest answers",
    tags: ['internal'],
    auth: 'operator',
    params: VenueVerdictsParams,
    responses: {
      200: { description: 'Verdicts and judgements', schema: VenueVerdicts },
      400: problem('Validation failed (`validation_failed`)'),
      404: problem('Unknown venue (`venue_not_found`)'),
      ...operatorProblems,
    },
  },
  getVerdictDistribution: {
    method: 'get',
    path: '/internal/crawl/verification/distribution',
    operationId: 'getVerdictDistribution',
    summary: 'How many facts and venues carry each verdict, per field',
    tags: ['internal'],
    auth: 'operator',
    responses: {
      200: { description: 'Counts over live venues', schema: VerdictDistribution },
      ...operatorProblems,
    },
  },
  listJudgeRuns: {
    method: 'get',
    path: '/internal/crawl/verification/judge/runs',
    operationId: 'listJudgeRuns',
    summary: "The LLM judge's run log, newest first",
    tags: ['internal'],
    auth: 'operator',
    query: JudgeRunQuery,
    responses: {
      200: { description: 'One page of runs', schema: JudgeRunList },
      400: problem('Validation failed (`validation_failed`)'),
      ...operatorProblems,
    },
  },
  getJudgeBudget: {
    method: 'get',
    path: '/internal/crawl/verification/judge/budget',
    operationId: 'getJudgeBudget',
    summary: "Today's judge budget (tokens and estimated cost) and its use",
    tags: ['internal'],
    auth: 'operator',
    responses: {
      200: { description: 'The local day', schema: JudgeBudget },
      ...operatorProblems,
    },
  },
  listSourceAccuracy: {
    method: 'get',
    path: '/internal/crawl/verification/accuracy',
    operationId: 'listSourceAccuracy',
    summary: 'Weekly precision per source kind or family and field',
    tags: ['internal'],
    auth: 'operator',
    query: SourceAccuracyQuery,
    responses: {
      200: { description: 'Points, oldest week first', schema: SourceAccuracyList },
      400: problem('Validation failed (`validation_failed`)'),
      ...operatorProblems,
    },
  },
  listPriorProposals: {
    method: 'get',
    path: '/internal/crawl/verification/prior-proposals',
    operationId: 'listPriorProposals',
    summary: 'Proposed source prior changes, newest first',
    tags: ['internal'],
    auth: 'operator',
    query: PriorProposalQuery,
    responses: {
      200: { description: 'One page of proposals', schema: PriorProposalList },
      400: problem('Validation failed (`validation_failed`)'),
      ...operatorProblems,
    },
  },
  approvePriorProposal: decide('approve'),
  rejectPriorProposal: decide('reject'),
} satisfies Record<string, RouteDef>
