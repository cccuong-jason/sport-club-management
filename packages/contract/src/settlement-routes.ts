import { z } from 'zod'
import { Id, Problem } from './common'
import { MatchView } from './matches'
import type { RouteDef } from './routes'
import {
  AnswerWaiverInput,
  MarkObligationPaidInput,
  MatchEventList,
  ObligationListQuery,
  OpenDisputeInput,
  ProposeWaiverInput,
  ResolveDisputeInput,
  SettlementObligationList,
  SettlementObligationView,
} from './settlement'

/*
 * Settlement routes (ADR 0026): obligations between the two clubs of a match,
 * disputes, penalty waivers and the match event log. Every mutation is
 * idempotent: repeating it with the same input returns the same state (same
 * `version`) and appends no event.
 */

const ClubParams = z.object({ clubId: Id })
const MatchParams = z.object({ clubId: Id, matchId: Id })
const ObligationParams = z.object({ clubId: Id, obligationId: Id })

const problem = (description: string) => ({ description, schema: Problem })

const clubProblems = {
  400: problem('Validation failed (`validation_failed`)'),
  401: problem('Not signed in (`unauthenticated`)'),
  403: problem('Club admin role required (`forbidden`)'),
  404: problem('Club, match or obligation not found, or not yours (`not_found`)'),
  500: problem('Unexpected error'),
}

const ruleProblems = {
  ...clubProblems,
  403: problem(
    'Forbidden (`forbidden`, `not_obligation_debtor`, `not_obligation_creditor`, `dispute_reason_not_allowed`, `resolution_not_allowed`, `cannot_answer_own_waiver`)',
  ),
  409: problem(
    'Not allowed in the current state (`obligation_not_pending`, `obligation_not_disputed`, `no_penalty_to_waive`, `waiver_already_proposed`, `no_waiver_to_answer`)',
  ),
}

const one = (description: string) => ({
  200: { description, schema: SettlementObligationView },
  ...ruleProblems,
})

export const settlementRoutes = {
  listObligations: {
    method: 'get',
    path: '/v1/clubs/{clubId}/obligations',
    operationId: 'listObligations',
    summary: 'What the club owes and is owed after its matches',
    tags: ['settlement'],
    auth: 'user',
    params: ClubParams,
    query: ObligationListQuery,
    responses: {
      200: { description: 'Obligations', schema: SettlementObligationList },
      ...clubProblems,
    },
  },
  getObligation: {
    method: 'get',
    path: '/v1/clubs/{clubId}/obligations/{obligationId}',
    operationId: 'getObligation',
    summary: 'One obligation, with the VietQR payload for the debtor',
    tags: ['settlement'],
    auth: 'user',
    params: ObligationParams,
    responses: {
      200: { description: 'Obligation', schema: SettlementObligationView },
      ...clubProblems,
    },
  },
  markObligationPaid: {
    method: 'post',
    path: '/v1/clubs/{clubId}/obligations/{obligationId}/mark-paid',
    operationId: 'markObligationPaid',
    summary: 'The debtor reports the transfer (optional bank reference); the creditor confirms',
    tags: ['settlement'],
    auth: 'user',
    params: ObligationParams,
    body: MarkObligationPaidInput,
    responses: one('Reported'),
  },
  confirmObligationReceipt: {
    method: 'post',
    path: '/v1/clubs/{clubId}/obligations/{obligationId}/confirm-receipt',
    operationId: 'confirmObligationReceipt',
    summary: 'The creditor confirms the money reached its account',
    tags: ['settlement'],
    auth: 'user',
    params: ObligationParams,
    responses: one('Confirmed'),
  },
  openObligationDispute: {
    method: 'post',
    path: '/v1/clubs/{clubId}/obligations/{obligationId}/dispute',
    operationId: 'openObligationDispute',
    summary: 'Either side disputes an obligation; reputation effects freeze until it is resolved',
    tags: ['settlement'],
    auth: 'user',
    params: ObligationParams,
    body: OpenDisputeInput,
    responses: one('Disputed'),
  },
  resolveObligationDispute: {
    method: 'post',
    path: '/v1/clubs/{clubId}/obligations/{obligationId}/dispute/resolve',
    operationId: 'resolveObligationDispute',
    summary: 'A side concedes a dispute (debtor: unpaid; creditor: paid or written_off)',
    tags: ['settlement'],
    auth: 'user',
    params: ObligationParams,
    body: ResolveDisputeInput,
    responses: one('Resolved'),
  },
  writeOffObligation: {
    method: 'post',
    path: '/v1/clubs/{clubId}/obligations/{obligationId}/write-off',
    operationId: 'writeOffObligation',
    summary: 'The creditor forgives an unpaid obligation',
    tags: ['settlement'],
    auth: 'user',
    params: ObligationParams,
    responses: one('Written off'),
  },
  proposeSettlementWaiver: {
    method: 'post',
    path: '/v1/clubs/{clubId}/matches/{matchId}/waiver',
    operationId: 'proposeSettlementWaiver',
    summary: 'Propose waiving the penalty (mutual agreement, weather, venue closed)',
    tags: ['settlement'],
    auth: 'user',
    params: MatchParams,
    body: ProposeWaiverInput,
    responses: { 200: { description: 'Proposed', schema: MatchView }, ...ruleProblems },
  },
  answerSettlementWaiver: {
    method: 'post',
    path: '/v1/clubs/{clubId}/matches/{matchId}/waiver/answer',
    operationId: 'answerSettlementWaiver',
    summary:
      "Accept or decline the other side's waiver; accepting turns the penalty into a plain refund",
    tags: ['settlement'],
    auth: 'user',
    params: MatchParams,
    body: AnswerWaiverInput,
    responses: { 200: { description: 'Answered', schema: MatchView }, ...ruleProblems },
  },
  listMatchEvents: {
    method: 'get',
    path: '/v1/clubs/{clubId}/matches/{matchId}/events',
    operationId: 'listMatchEvents',
    summary: 'The match event log (deadline sweeps and settlement), oldest first',
    tags: ['settlement'],
    auth: 'user',
    params: MatchParams,
    responses: { 200: { description: 'Events', schema: MatchEventList }, ...clubProblems },
  },
  operatorResolveObligation: {
    method: 'post',
    path: '/internal/obligations/{obligationId}/resolve',
    operationId: 'operatorResolveObligation',
    summary: 'An operator resolves a disputed obligation (internal operator token)',
    tags: ['settlement', 'internal'],
    auth: 'operator',
    params: z.object({ obligationId: Id }),
    body: ResolveDisputeInput,
    responses: {
      200: {
        description: 'Resolved',
        schema: z.object({ id: Id, status: z.string(), version: z.number().int() }),
      },
      400: problem('Validation failed (`validation_failed`)'),
      401: problem('No valid internal token (`unauthenticated`)'),
      403: problem('Not an operator token (`forbidden`)'),
      404: problem('Unknown obligation (`not_found`)'),
      409: problem('Not disputed (`obligation_not_disputed`)'),
      500: problem('Unexpected error'),
    },
  },
} satisfies Record<string, RouteDef>
