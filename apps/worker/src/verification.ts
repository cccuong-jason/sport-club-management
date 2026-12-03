import type { PgBoss } from 'pg-boss'
import type { ObservationField } from '@scm/contract'
import {
  chainInterpreters,
  dispatchInquiries,
  expireInquiries,
  expireStaleClaims,
  planInquiryTasks,
  processInquiryReplies,
  rulesReplyInterpreter,
  type Database,
  type InquiryReplyInterpreter,
  type InterpretedAnswer,
  type VenueActor,
  type VenueMessenger,
} from '@scm/core'
import { pageToCandidates, type Extractor, type StoredDocument } from '@scm/crawler'
import { SCHEDULE_TZ } from './queue'

/*
 * Remote venue verification jobs (ADR 0028). One pg-boss queue runs a tick every ten
 * minutes in Asia/Ho_Chi_Minh: expire abandoned claims, time out unanswered inquiries
 * (scheduling retries), interpret new replies, queue venues worth asking and send what
 * is due inside the local send window. Every step is idempotent, so an overlapping or
 * repeated tick changes nothing twice.
 */

export const VERIFICATION_QUEUE = 'venue-verification-tick'
export const VERIFICATION_CRON = '*/10 * * * *'
export const VERIFICATION_ACTOR: VenueActor = { kind: 'service', id: 'verification-worker' }

/** Facts a venue's reply can answer (identity facts such as name or location are not). */
const REPLY_FIELDS = new Set<ObservationField>([
  'status',
  'price',
  'opening_hours',
  'pitch_types',
  'pitch_count',
  'surface',
  'lighting',
  'parking',
])

/**
 * Reads a free-text reply with the crawler's Extractor (the LLM in production): the
 * reply is treated as a one-venue page, mapped through the same normalizers as crawled
 * pages, and only reply-answerable facts are kept. A closure notice is a `closed`
 * verdict; any other answer confirms the venue; nothing usable is `unclear`. A disabled
 * extractor answers `unclear`, so the rules interpreter's verdict stands.
 */
export function extractorReplyInterpreter(extractor: Extractor): InquiryReplyInterpreter {
  const id = `reply:${extractor.id}`
  return {
    id,
    async interpret(ctx) {
      const unclear = { verdict: 'unclear' as const, answers: [], interpreter: id }
      if (!extractor.availability().enabled || ctx.text.trim() === '') return unclear
      const { page } = await extractor.extract({
        url: null,
        text: ctx.text,
        title: ctx.venueName,
        images: [],
      })
      // The reply is about the venue we asked; the model may leave the name empty.
      const venues = page.venues.slice(0, 1).map((v) => ({ ...v, name: ctx.venueName }))
      const doc: StoredDocument = {
        meta: {
          key: 'inquiry-reply',
          runId: null,
          source: 'web_page',
          sourceRef: 'inquiry-reply',
          url: null,
          kind: 'inquiry-reply',
          contentType: 'text/plain',
          byteSize: ctx.text.length,
          sha256: '',
          httpStatus: null,
          fetchedAt: ctx.receivedAt,
          publishedAt: null,
          related: [],
        },
        bytes: new Uint8Array(),
        related: [],
      }
      const mapped = pageToCandidates(
        doc,
        { isVenuePage: venues.length > 0, postDate: null, venues },
        extractor.id,
        ctx.text,
      )
      const answers: InterpretedAnswer[] = (mapped.candidates[0]?.observations ?? [])
        .filter((o) => REPLY_FIELDS.has(o.field))
        .map((o) => ({ field: o.field, value: o.value, confidence: o.extractorConfidence ?? 0.5 }))
      if (answers.length === 0) return unclear
      const closed = answers.some((a) => a.field === 'status' && a.value !== 'open')
      return { verdict: closed ? 'closed' : 'confirmed', answers, interpreter: id }
    },
  }
}

/** Rules first (cheap, deterministic); the extractor only for replies the rules cannot read. */
export function replyInterpreter(extractor: Extractor | null): InquiryReplyInterpreter {
  const rules = rulesReplyInterpreter()
  return extractor ? chainInterpreters(rules, extractorReplyInterpreter(extractor)) : rules
}

export type VerificationTickDeps = {
  db: Database
  messenger: VenueMessenger
  interpreter: InquiryReplyInterpreter
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
}

const STEPS = ['claims', 'timeouts', 'replies', 'plan', 'dispatch'] as const
type Step = (typeof STEPS)[number]

/** A step that fails is logged by error code and does not stop the others. */
export async function runVerificationTick(deps: VerificationTickDeps) {
  const now = deps.now?.() ?? new Date()
  const log = deps.log ?? (() => {})
  const opts = { now }
  const run: Record<Step, () => Promise<unknown>> = {
    claims: () => expireStaleClaims(deps.db, VERIFICATION_ACTOR, opts),
    timeouts: () => expireInquiries(deps.db, VERIFICATION_ACTOR, opts),
    replies: () => processInquiryReplies(deps.db, VERIFICATION_ACTOR, deps.interpreter, opts),
    plan: () => planInquiryTasks(deps.db, VERIFICATION_ACTOR, opts),
    dispatch: () =>
      dispatchInquiries(deps.db, VERIFICATION_ACTOR, { messenger: deps.messenger, now }),
  }
  const result: Partial<Record<Step, unknown>> = {}
  const failed: Step[] = []
  for (const step of STEPS) {
    try {
      result[step] = await run[step]()
    } catch (err) {
      failed.push(step)
      const code =
        err && typeof err === 'object' && 'problemCode' in err
          ? String(err.problemCode)
          : err instanceof Error
            ? err.name
            : 'unknown'
      log({ event: 'verification_step_failed', step, code })
    }
  }
  log({ event: 'verification_tick', at: now.toISOString(), ...result, failed })
  return { ...result, failed }
}

/** The tick queue (one tick at a time) and its worker. */
export async function registerVerification(
  boss: PgBoss,
  deps: VerificationTickDeps,
  opts: { pollingIntervalSeconds?: number } = {},
) {
  const options = { policy: 'singleton' as const, retryLimit: 0, expireInSeconds: 15 * 60 }
  if (!(await boss.getQueue(VERIFICATION_QUEUE))) {
    await boss.createQueue(VERIFICATION_QUEUE, options)
  }
  await boss.work(
    VERIFICATION_QUEUE,
    { batchSize: 1, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 5 },
    async () => {
      await runVerificationTick(deps)
    },
  )
}

/** Every ten minutes, local time (long-running worker only). */
export async function scheduleVerification(boss: PgBoss) {
  await boss.schedule(VERIFICATION_QUEUE, VERIFICATION_CRON, {}, { tz: SCHEDULE_TZ })
}
