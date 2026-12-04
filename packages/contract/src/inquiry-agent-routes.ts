import { Problem } from './common'
import {
  AgentConversation,
  AgentConversationDetail,
  AgentConversationIdParams,
  AgentConversationList,
  AgentConversationQuery,
  AgentDraftIdParams,
  AgentOutboxItem,
  AgentSettings,
  ApproveDraftInput,
  OwnerMessageInput,
  UpdateAgentSettingsInput,
} from './inquiry-agent'
import type { RouteDef } from './routes'

const p = (description: string) => ({ description, schema: Problem })
const tokenProblems = {
  400: p('Validation failed (`validation_failed`)'),
  401: p('Missing or unknown internal token (`unauthenticated`)'),
  403: p('Token lacks the operator role (`forbidden`)'),
  500: p('Unexpected error'),
}
const noConversation = p('No such conversation (`not_found`)')
const notOpen = p('The conversation is finished (`agent_conversation_not_open`)')

/** Inquiry agent owner controls (ADR 0032). Operator token only. Spread into `routes`. */
export const inquiryAgentRoutes = {
  getInquiryAgentSettings: {
    method: 'get',
    path: '/internal/inquiry-agent/settings',
    operationId: 'getInquiryAgentSettings',
    summary: 'Mode, pause state, warm-up and today’s usage against the caps',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    responses: { 200: { description: 'Settings', schema: AgentSettings }, ...tokenProblems },
  },
  updateInquiryAgentSettings: {
    method: 'patch',
    path: '/internal/inquiry-agent/settings',
    operationId: 'updateInquiryAgentSettings',
    summary: 'Switch between draft_only and auto, or (re)start the warm-up schedule',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    body: UpdateAgentSettingsInput,
    responses: { 200: { description: 'Settings', schema: AgentSettings }, ...tokenProblems },
  },
  pauseInquiryAgent: {
    method: 'post',
    path: '/internal/inquiry-agent/pause',
    operationId: 'pauseInquiryAgent',
    summary: 'Pause all sending until resumed (kill switch)',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    responses: { 200: { description: 'Settings', schema: AgentSettings }, ...tokenProblems },
  },
  resumeInquiryAgent: {
    method: 'post',
    path: '/internal/inquiry-agent/resume',
    operationId: 'resumeInquiryAgent',
    summary: 'Resume sending (also clears an automatic block or rate-limit pause)',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    responses: { 200: { description: 'Settings', schema: AgentSettings }, ...tokenProblems },
  },
  listAgentConversations: {
    method: 'get',
    path: '/internal/inquiry-agent/conversations',
    operationId: 'listAgentConversations',
    summary: 'Conversations, most recently updated first',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    query: AgentConversationQuery,
    responses: {
      200: { description: 'Conversations', schema: AgentConversationList },
      ...tokenProblems,
    },
  },
  getAgentConversation: {
    method: 'get',
    path: '/internal/inquiry-agent/conversations/{conversationId}',
    operationId: 'getAgentConversation',
    summary: 'A conversation with its full transcript and the facts it recorded',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentConversationIdParams,
    responses: {
      200: { description: 'The conversation', schema: AgentConversationDetail },
      ...tokenProblems,
      404: noConversation,
    },
  },
  approveAgentDraft: {
    method: 'post',
    path: '/internal/inquiry-agent/drafts/{draftId}/approve',
    operationId: 'approveAgentDraft',
    summary: 'Approve a draft (optionally with edited text); the throttled sender sends it',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentDraftIdParams,
    body: ApproveDraftInput,
    responses: {
      200: { description: 'The queued message', schema: AgentOutboxItem },
      ...tokenProblems,
      404: p('No such draft (`not_found`)'),
      409: p('Not a draft any more (`agent_draft_not_pending`), or the venue opted out'),
    },
  },
  discardAgentDraft: {
    method: 'post',
    path: '/internal/inquiry-agent/drafts/{draftId}/discard',
    operationId: 'discardAgentDraft',
    summary: 'Discard a draft or a queued message that has not been sent',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentDraftIdParams,
    responses: {
      200: { description: 'The discarded message', schema: AgentOutboxItem },
      ...tokenProblems,
      404: p('No such draft (`not_found`)'),
      409: p('Already sent or being sent (`agent_draft_not_pending`)'),
    },
  },
  sendAgentOwnerMessage: {
    method: 'post',
    path: '/internal/inquiry-agent/conversations/{conversationId}/messages',
    operationId: 'sendAgentOwnerMessage',
    summary:
      'Queue the owner’s own message (replaces a pending draft; takes the conversation over)',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentConversationIdParams,
    body: OwnerMessageInput,
    responses: {
      200: { description: 'The queued message', schema: AgentOutboxItem },
      ...tokenProblems,
      404: noConversation,
      409: p(
        'The venue asked not to be contacted (`venue_do_not_contact`), the number is not the ' +
          'venue’s (`agent_conversation_not_open`), or a message is being sent ' +
          '(`agent_draft_not_pending`)',
      ),
    },
  },
  takeOverAgentConversation: {
    method: 'post',
    path: '/internal/inquiry-agent/conversations/{conversationId}/takeover',
    operationId: 'takeOverAgentConversation',
    summary: 'The owner takes over: the agent stops drafting (pending agent drafts are discarded)',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentConversationIdParams,
    responses: {
      200: { description: 'The conversation', schema: AgentConversation },
      ...tokenProblems,
      404: noConversation,
      409: notOpen,
    },
  },
  resumeAgentConversation: {
    method: 'post',
    path: '/internal/inquiry-agent/conversations/{conversationId}/resume',
    operationId: 'resumeAgentConversation',
    summary: 'Hand the conversation back to the agent (after a hand-off or a takeover)',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentConversationIdParams,
    responses: {
      200: { description: 'The conversation', schema: AgentConversation },
      ...tokenProblems,
      404: noConversation,
      409: p('Finished or opted out (`agent_conversation_not_open`, `venue_do_not_contact`)'),
    },
  },
  closeAgentConversation: {
    method: 'post',
    path: '/internal/inquiry-agent/conversations/{conversationId}/close',
    operationId: 'closeAgentConversation',
    summary:
      'Close a conversation: answers recorded so far stay; without answers the inquiry is cancelled',
    tags: ['internal', 'inquiry-agent'],
    auth: 'operator',
    params: AgentConversationIdParams,
    responses: {
      200: { description: 'The conversation', schema: AgentConversation },
      ...tokenProblems,
      404: noConversation,
      409: notOpen,
    },
  },
} satisfies Record<string, RouteDef>
