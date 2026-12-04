import type { Context, Hono } from 'hono'
import type { z } from 'zod'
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
  inquiryAgentRoutes as r,
} from '@scm/contract'
import {
  approveAgentDraft,
  closeAgentConversation,
  discardAgentDraft,
  getAgentConversation,
  getAgentSettings,
  listAgentConversations,
  pauseAgent,
  queueOwnerMessage,
  resumeAgent,
  resumeAgentConversation,
  takeOverAgentConversation,
  updateAgentSettings,
  type Database,
} from '@scm/core'
import { authorize, type InternalAuth } from './internal-auth'
import { HttpProblem } from './problem'
import { reply } from './respond'

export type InquiryAgentDeps = {
  db: Database | null
  internalAuth?: InternalAuth
  /** INQUIRY_AGENT_KILL_SWITCH as the worker sees it, shown in the settings. */
  killSwitch?: boolean
  now: () => Date
}

const honoPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')
const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T
const send = <S extends z.ZodType>(c: Context, schema: S, value: unknown) =>
  reply(c, schema, json<z.input<S>>(value))

async function body(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw new HttpProblem('bad_request', 'Body must be JSON')
  }
}

/**
 * Owner controls of the inquiry agent (ADR 0032): settings and the pause-all switch, the
 * conversation list and transcript, drafts (approve, edit, discard), the owner's own
 * messages, take over, resume and close. Operator token only. Approving queues a message;
 * the agent worker sends it inside the account-safety limits.
 */
export function mountInquiryAgentRoutes(app: Hono, deps: InquiryAgentDeps) {
  const db = (): Database => {
    if (!deps.db) throw new HttpProblem('internal', 'Database is not configured')
    return deps.db
  }
  const internal: InternalAuth = deps.internalAuth ?? (() => null)
  const operator = (c: Context) => authorize(c, internal, 'operator')
  const opts = () => ({ now: deps.now(), killSwitch: deps.killSwitch ?? false })

  app.get(honoPath(r.getInquiryAgentSettings.path), async (c) => {
    const who = operator(c)
    return send(c, AgentSettings, await getAgentSettings(db(), who, opts()))
  })

  app.patch(honoPath(r.updateInquiryAgentSettings.path), async (c) => {
    const who = operator(c)
    const input = UpdateAgentSettingsInput.parse(await body(c))
    return send(c, AgentSettings, await updateAgentSettings(db(), who, input, opts()))
  })

  app.post(honoPath(r.pauseInquiryAgent.path), async (c) => {
    const who = operator(c)
    return send(c, AgentSettings, await pauseAgent(db(), who, opts()))
  })

  app.post(honoPath(r.resumeInquiryAgent.path), async (c) => {
    const who = operator(c)
    return send(c, AgentSettings, await resumeAgent(db(), who, opts()))
  })

  app.get(honoPath(r.listAgentConversations.path), async (c) => {
    const who = operator(c)
    const query = AgentConversationQuery.parse(c.req.query())
    return send(c, AgentConversationList, {
      items: await listAgentConversations(db(), who, query),
    })
  })

  app.get(honoPath(r.getAgentConversation.path), async (c) => {
    const who = operator(c)
    const { conversationId } = AgentConversationIdParams.parse(c.req.param())
    return send(c, AgentConversationDetail, await getAgentConversation(db(), who, conversationId))
  })

  app.post(honoPath(r.approveAgentDraft.path), async (c) => {
    const who = operator(c)
    const { draftId } = AgentDraftIdParams.parse(c.req.param())
    const input = ApproveDraftInput.parse(await body(c))
    return send(c, AgentOutboxItem, await approveAgentDraft(db(), who, draftId, input, opts()))
  })

  app.post(honoPath(r.discardAgentDraft.path), async (c) => {
    const who = operator(c)
    const { draftId } = AgentDraftIdParams.parse(c.req.param())
    return send(c, AgentOutboxItem, await discardAgentDraft(db(), who, draftId, opts()))
  })

  app.post(honoPath(r.sendAgentOwnerMessage.path), async (c) => {
    const who = operator(c)
    const { conversationId } = AgentConversationIdParams.parse(c.req.param())
    const input = OwnerMessageInput.parse(await body(c))
    return send(
      c,
      AgentOutboxItem,
      await queueOwnerMessage(db(), who, conversationId, input, opts()),
    )
  })

  const conversationAction =
    (
      action: (
        db: Database,
        who: ReturnType<typeof operator>,
        id: string,
        o: ReturnType<typeof opts>,
      ) => Promise<unknown>,
    ) =>
    async (c: Context) => {
      const who = operator(c)
      const { conversationId } = AgentConversationIdParams.parse(c.req.param())
      return send(c, AgentConversation, await action(db(), who, conversationId, opts()))
    }

  app.post(
    honoPath(r.takeOverAgentConversation.path),
    conversationAction(takeOverAgentConversation),
  )
  app.post(honoPath(r.resumeAgentConversation.path), conversationAction(resumeAgentConversation))
  app.post(honoPath(r.closeAgentConversation.path), conversationAction(closeAgentConversation))
}
