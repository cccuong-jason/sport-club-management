import { z } from 'zod'
import { Id, Problem } from './common'
import type { RouteDef } from './routes'
import {
  AppealResultDisputeInput,
  DecideResultDisputeInput,
  ResultDisputeList,
  ResultDisputeListQuery,
  ResultDisputeOperatorView,
  ResultDisputeView,
} from './result-disputes'

/*
 * Disputed results (ADR 0041). Clubs read their match's dispute and may appeal a
 * decision once; operators (internal operator token) work the queue and decide. Every
 * mutation is idempotent: the same command again returns the same state and version.
 */

const MatchParams = z.object({ clubId: Id, matchId: Id })
const DisputeParams = z.object({ disputeId: Id })

const problem = (description: string) => ({ description, schema: Problem })

const clubProblems = {
  400: problem('Validation failed (`validation_failed`)'),
  401: problem('Not signed in (`unauthenticated`)'),
  403: problem('Club admin role required (`forbidden`)'),
  404: problem('Club, match or dispute not found, or not yours (`not_found`)'),
  500: problem('Unexpected error'),
}

const operatorProblems = {
  400: problem('Validation failed (`validation_failed`)'),
  401: problem('No valid internal token (`unauthenticated`)'),
  403: problem('Not an operator token (`forbidden`)'),
  404: problem('Unknown dispute (`not_found`)'),
  500: problem('Unexpected error'),
}

export const resultDisputeRoutes = {
  getResultDispute: {
    method: 'get',
    path: '/v1/clubs/{clubId}/matches/{matchId}/result-dispute',
    operationId: 'getResultDispute',
    summary: "The match's result dispute: both claims, the decision and the appeal window",
    tags: ['matches'],
    auth: 'user',
    params: MatchParams,
    responses: { 200: { description: 'Dispute', schema: ResultDisputeView }, ...clubProblems },
  },
  appealResultDispute: {
    method: 'post',
    path: '/v1/clubs/{clubId}/matches/{matchId}/result-dispute/appeal',
    operationId: 'appealResultDispute',
    summary: "Appeal the operator's decision once, inside the appeal window (club admins)",
    tags: ['matches'],
    auth: 'user',
    params: MatchParams,
    body: AppealResultDisputeInput,
    responses: {
      200: { description: 'Appealed', schema: ResultDisputeView },
      ...clubProblems,
      409: problem(
        'Not decided, already appealed or final (`appeal_not_allowed`), or too late (`appeal_window_closed`)',
      ),
    },
  },
  listResultDisputes: {
    method: 'get',
    path: '/internal/result-disputes',
    operationId: 'listResultDisputes',
    summary: 'The dispute queue (open and appealed, oldest first) or disputes in one status',
    tags: ['matches', 'internal'],
    auth: 'operator',
    query: ResultDisputeListQuery,
    responses: {
      200: { description: 'Disputes', schema: ResultDisputeList },
      ...operatorProblems,
    },
  },
  getResultDisputeForOperator: {
    method: 'get',
    path: '/internal/result-disputes/{disputeId}',
    operationId: 'getResultDisputeForOperator',
    summary: "Both sides' claims, check-in evidence, the event log and every decision",
    tags: ['matches', 'internal'],
    auth: 'operator',
    params: DisputeParams,
    responses: {
      200: { description: 'Dispute', schema: ResultDisputeOperatorView },
      ...operatorProblems,
    },
  },
  decideResultDispute: {
    method: 'post',
    path: '/internal/result-disputes/{disputeId}/decide',
    operationId: 'decideResultDispute',
    summary:
      'Decide a result or void the match. Provisional until the appeal window passes; final after an appeal',
    tags: ['matches', 'internal'],
    auth: 'operator',
    params: DisputeParams,
    body: DecideResultDisputeInput,
    responses: {
      200: { description: 'Decided', schema: ResultDisputeOperatorView },
      ...operatorProblems,
      409: problem(
        'Settled or final (`dispute_not_open`), or already decided differently (`dispute_already_decided`)',
      ),
    },
  },
} satisfies Record<string, RouteDef>
