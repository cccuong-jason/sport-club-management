import type { ObservationField } from '@scm/contract'
import {
  AGENT_SLOT_FIELDS,
  agentContactDirectory,
  combineAgentReaders,
  pauseAgentForLostSession,
  processAgentTurns,
  recordAgentInboundMessage,
  rulesAgentReader,
  sendDueAgentMessages,
  startAgentConversations,
  sweepAgentConversations,
  zaloPersonalMessenger,
  type AgentReader,
  type Database,
  type InterpretedAnswer,
  type VenueActor,
  type ZaloTransport,
} from '@scm/core'
import {
  isCrawlError,
  pageToCandidates,
  type ConversationReader,
  type StoredDocument,
} from '@scm/crawler'
import { counters, JobError, type JobContext, type JobHandler } from './scheduler'
import { startZcaListener, zcaTransport, type ZcaSession } from './zalo/transport'

/*
 * The inquiry agent's runtime (ADR 0032). Only a worker started with INQUIRY_AGENT=true and
 * Zalo credentials runs it, and exactly one should. It owns the personal Zalo session: the
 * listener records what venues (and the owner on the phone) write, and the scheduler's
 * `inquiry_agent_tick` job (ADR 0031, every minute, under a lease) sweeps, starts
 * conversations, reads turns and sends what is due. The personal messenger is built here and
 * nowhere else: the ADR 0028 verification tick never sees it.
 */

export const AGENT_ACTOR: VenueActor = { kind: 'service', id: 'inquiry-agent' }

/** Facts the agent asks for (identity facts and amenities are not part of the script). */
const AGENT_FIELDS = new Set<ObservationField>(Object.values(AGENT_SLOT_FIELDS).flat())

const READ_DOC = (at: string): StoredDocument => ({
  meta: {
    key: 'agent-conversation',
    runId: null,
    source: 'web_page',
    sourceRef: 'agent-conversation',
    url: null,
    kind: 'agent-conversation',
    contentType: 'text/plain',
    byteSize: 0,
    sha256: '',
    httpStatus: null,
    fetchedAt: at,
    publishedAt: null,
    related: [],
  },
  bytes: new Uint8Array(),
  related: [],
})

/**
 * Core's AgentReader over the crawler's LLM conversation reader. Facts go through the same
 * normalizers as crawled pages, so prices and phones are parsed by tested code, not by the
 * model. A reader without a key answers null (the rules reading stands). An outage throws
 * (the turn stays unread and is retried); an answer the model refused or broke is null too,
 * and the rules reading (usually `unclear`, a hand-off) stands.
 */
export function llmAgentReader(reader: ConversationReader): AgentReader {
  return {
    id: reader.id,
    async read(ctx) {
      if (!reader.availability().enabled) return null
      let reading
      try {
        reading = (await reader.read(ctx)).reading
      } catch (e) {
        if (isCrawlError(e) && !e.retryable) return null
        throw e
      }
      const at = ctx.newMessages.at(-1)?.at ?? new Date(0).toISOString()
      const confidence = Math.min(1, Math.max(0, reading.confidence))
      const mapped = pageToCandidates(
        READ_DOC(at),
        {
          isVenuePage: true,
          postDate: null,
          venues: [
            {
              name: ctx.venueName,
              address: null,
              phones: reading.phones,
              zalo: reading.zalo,
              website: null,
              prices: reading.prices,
              openingHours: reading.openingHours,
              pitchTypes: reading.pitchTypes,
              pitchCount: reading.pitchCount,
              surface: null,
              lighting: null,
              parking: null,
              statusNotice: null,
              confidence,
            },
          ],
        },
        reader.id,
        '',
      )
      const answers: InterpretedAnswer[] = (mapped.candidates[0]?.observations ?? [])
        .filter((o) => AGENT_FIELDS.has(o.field) && o.field !== 'status')
        .map((o) => ({ field: o.field, value: o.value, confidence: o.extractorConfidence ?? 0.5 }))
      // The venue speaking about itself in its own chat: its status statement is direct.
      if (reading.venueStatus) {
        answers.push({ field: 'status', value: reading.venueStatus, confidence: confidence * 0.9 })
      }
      return { intent: reading.intent, answers, declined: reading.declined, reader: reader.id }
    },
  }
}

/** Rules first for opt-outs; the model reads the rest when configured. */
export function agentReader(llm: ConversationReader | null): AgentReader {
  return combineAgentReaders(rulesAgentReader(), llm ? llmAgentReader(llm) : null)
}

export type InquiryAgentDeps = {
  db: Database
  session: ZcaSession
  reader: AgentReader
  /** INQUIRY_AGENT_KILL_SWITCH: nothing starts and nothing is sent while set. */
  killSwitch: boolean
  now?: () => Date
  /** Typing pauses (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>
  log?: (event: Record<string, unknown>) => void
}

const STEPS = ['sweep', 'start', 'turns', 'send'] as const
type Step = (typeof STEPS)[number]

/** A loggable code for an error: problem code, string code, error name; never the message. */
export const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'problemCode' in e
    ? String(e.problemCode)
    : e && typeof e === 'object' && 'code' in e && typeof e.code === 'string'
      ? e.code
      : e instanceof Error
        ? e.name
        : 'unknown'

/** Builds the tick (one step failing does not stop the others) and the listener handlers. */
export function inquiryAgent(deps: InquiryAgentDeps) {
  const log = deps.log ?? (() => {})
  const clock = deps.now ?? (() => new Date())
  const transport: ZaloTransport = zcaTransport(deps.session)
  const messenger = zaloPersonalMessenger({
    transport,
    contacts: agentContactDirectory(deps.db, AGENT_ACTOR, { now: clock }),
    sleep: deps.sleep,
  })
  const killSwitch = deps.killSwitch

  async function tick(now: Date = clock()) {
    const opts = { now }
    const run: Record<Step, () => Promise<unknown>> = {
      sweep: () => sweepAgentConversations(deps.db, AGENT_ACTOR, opts),
      start: () => startAgentConversations(deps.db, AGENT_ACTOR, { ...opts, killSwitch }),
      turns: () => processAgentTurns(deps.db, AGENT_ACTOR, deps.reader, opts),
      send: () => sendDueAgentMessages(deps.db, AGENT_ACTOR, messenger, { ...opts, killSwitch }),
    }
    const result: Partial<Record<Step, unknown>> = {}
    const failed: Step[] = []
    for (const step of STEPS) {
      try {
        result[step] = await run[step]()
      } catch (e) {
        failed.push(step)
        log({ event: 'agent_step_failed', step, code: errorCode(e) })
      }
    }
    log({ event: 'agent_tick', at: now.toISOString(), ...result, failed })
    return { ...result, failed }
  }

  const handlers = {
    async onInbound(m: Parameters<Parameters<typeof startZcaListener>[1]['onInbound']>[0]) {
      const r = await recordAgentInboundMessage(
        deps.db,
        AGENT_ACTOR,
        { transport: 'zalo_personal', ...m, occurredAt: m.occurredAt.toISOString() },
        { now: clock() },
      )
      // Only the outcome; never the text, the user id or the phone.
      if (r.status !== 'ignored') log({ event: 'agent_inbound', status: r.status })
    },
    async onSessionLost(code: number) {
      const r = await pauseAgentForLostSession(deps.db, AGENT_ACTOR, { now: clock() })
      log({ event: 'agent_session_lost', code, paused: r.paused })
    },
    log,
  }

  return { tick, handlers, messenger }
}

/** The scheduler's handler: one tick; failed steps fail the run with a code. */
export function agentJobHandler(agent: Pick<ReturnType<typeof inquiryAgent>, 'tick'>): JobHandler {
  return async (ctx: JobContext) => {
    const { failed, ...steps } = await agent.tick(ctx.now())
    const result = counters({ ...steps, failed })
    if (failed.length > 0) throw new JobError('steps_failed', result)
    return result
  }
}

/**
 * Starts the listener. The tick is not run here: the returned `job` is registered with the
 * scheduler as `inquiry_agent_tick`.
 */
export function startInquiryAgent(deps: InquiryAgentDeps) {
  const agent = inquiryAgent(deps)
  const listener = startZcaListener(deps.session, agent.handlers)
  return {
    job: agentJobHandler(agent),
    async stop() {
      listener.stop()
      await listener.drain()
    },
  }
}
