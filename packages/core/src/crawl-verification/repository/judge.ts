import type { ObservationField, SourceKind } from '@scm/contract'
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { crawlSnapshots } from '../../db/crawler-schema'
import {
  llmJudgeBudgetDays,
  llmJudgeCache,
  llmJudgeRuns,
  llmJudgeVerdicts,
  venueFieldVerdicts,
} from '../../db/crawl-verification-schema'
import { observations, venues } from '../../db/venue-schema'
import { withOpsRole } from '../../ops/repository/tx'
import {
  canonicalJson,
  sourceFamily,
  type EvidenceRef,
  type FieldVerdictKind,
} from '../../venue-truth/domain'
import { recomputeVenue, valueHashOf } from '../../venue-truth/repository/truth'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import {
  buildJudgeRequest,
  costMicros,
  DEFAULT_LLM_JUDGE_CONFIG,
  estimateJudgeTokens,
  JUDGE_PROMPT_VERSION,
  JUDGE_SYSTEM_PROMPT,
  judgeCacheKey,
  judgeUserPrompt,
  localDay,
  maskPhones,
  validateJudgeResponse,
  type JudgedField,
  type JudgeQuestionInput,
  type JudgeRequest,
  type JudgeSnapshot,
  type JudgeSnapshotMeta,
  type LlmJudgeConfig,
} from '../domain'

/*
 * The LLM judge run (ADR 0045). Picks venues whose facts conflict, went stale or rest on a
 * single source, sends the stored snapshots' text (personal data filtered) with the candidate
 * values, validates the answers (exact quotes) and turns accepted ones into low-weight
 * `llm_assessment` observations, then recomputes the venue.
 *
 * Costs: a request is cached by (prompt version, model, request hash) and a venue whose
 * request was already judged is skipped. Every call reserves its upper bound against the
 * daily token and cost budget first (one conditional UPDATE), and the run stops hard when
 * the reservation fails. No model, no key: the run is logged as `not_configured`
 * (`llm_not_configured`) and the deterministic corroboration is unaffected.
 */

export type JudgePrompt = { system: string; user: string; maxOutputTokens: number }

export type JudgeUsage = { inputTokens: number; outputTokens: number }

/** A model behind the provider interface (the worker adapts the crawler's LLM providers). */
export interface JudgeModel {
  readonly provider: string
  readonly model: string
  availability(): { enabled: true } | { enabled: false; code: string }
  /** Resolves with the raw structured output; throws an error with a `code` (and `usage`). */
  judge(prompt: JudgePrompt): Promise<{ output: unknown; usage: JudgeUsage }>
}

export type SnapshotForText = JudgeSnapshotMeta & { kind: string; contentType: string }

/** Turns a stored snapshot into plain text with personal data removed (the worker's reader). */
export interface SnapshotTextSource {
  text(
    snapshot: SnapshotForText,
    ctx: {
      /** The venue's own candidate phone numbers (E.164); any other number is masked. */
      allowedPhones: string[]
      /** Venue names and local phone numbers to centre a long page on. */
      focus: string[]
      maxChars: number
    },
  ): Promise<string | null>
}

export type JudgeRunStatus = 'succeeded' | 'stopped' | 'failed' | 'not_configured'

export type JudgeRunResult = {
  runId: string
  status: JudgeRunStatus
  stopReason: string | null
  errorCode: string | null
  venuesConsidered: number
  judged: number
  calls: number
  cacheHits: number
  accepted: number
  rejected: number
  missing: number
  skipped: Record<string, number>
  inputTokens: number
  outputTokens: number
  costMicros: number
}

const JUDGED: readonly FieldVerdictKind[] = ['conflicting', 'stale']

type VenueWork = { venueId: string }

/** Venues to judge, most urgent first: conflicts, then stale facts, then single sources. */
async function selectVenues(tx: Tx, cfg: LlmJudgeConfig): Promise<VenueWork[]> {
  const fields = sql.join(
    cfg.fields.map((f) => sql`${f}`),
    sql`, `,
  )
  const rows = await tx.execute(sql`
    select w.venue_id as "venueId"
    from (
      select vfv.venue_id,
             min(case
                   when vfv.verdict = 'conflicting' then 0
                   when vfv.verdict = 'stale' then 1
                   else 2
                 end) as prio
      from venue_field_verdicts vfv
      join venues v on v.id = vfv.venue_id and v.merged_into_id is null
      where (vfv.field in (${fields}) and vfv.verdict in ('conflicting', 'stale'))
         or (vfv.field = 'existence' and vfv.verdict = 'single_source')
      group by vfv.venue_id
    ) w
    left join (
      select venue_id, max(created_at) as last_judged
      from llm_judge_verdicts group by venue_id
    ) j on j.venue_id = w.venue_id
    order by w.prio, j.last_judged asc nulls first, w.venue_id
    limit ${cfg.maxVenuesPerRun}
  `)
  return rowsOf<VenueWork>(rows)
}

type CandidateObs = {
  id: string
  field: ObservationField
  factKey: string
  value: unknown
  source: SourceKind
  sourceRef: string
  observedAt: Date
  evidenceKey: string | null
}

export type VenueJudgeWork = {
  venueName: string | null
  questions: JudgeQuestionInput[]
  snapshots: SnapshotForText[]
  allowedPhones: string[]
  focus: string[]
  cacheKey: string
}

/** The distinct source references of a venue's observations that cite one snapshot, sorted. */
export function objectRefsOf(
  obs: readonly { sourceRef: string; evidenceKey: string | null }[],
  snapshotKey: string,
): string[] {
  return [
    ...new Set(obs.filter((o) => o.evidenceKey === snapshotKey).map((o) => o.sourceRef)),
  ].sort()
}

/**
 * The questions and snapshots for one venue, from the corroboration projection and stored
 * metadata only. Null when there is nothing to ask or no snapshot to read.
 */
export async function venueJudgeWork(
  tx: Tx,
  venueId: string,
  model: string,
  cfg: LlmJudgeConfig,
): Promise<VenueJudgeWork | { skip: string }> {
  const [venue] = await tx
    .select({ name: venues.displayName })
    .from(venues)
    .where(eq(venues.id, venueId))
  if (!venue) return { skip: 'venue_missing' }
  const verdicts = await tx
    .select({
      field: venueFieldVerdicts.field,
      factKey: venueFieldVerdicts.factKey,
      verdict: venueFieldVerdicts.verdict,
      evidence: venueFieldVerdicts.evidence,
    })
    .from(venueFieldVerdicts)
    .where(eq(venueFieldVerdicts.venueId, venueId))
  const singleSource = verdicts.some(
    (v) => v.field === 'existence' && v.verdict === 'single_source',
  )
  const asked = verdicts
    .filter((v) => (cfg.fields as readonly string[]).includes(v.field))
    .filter(
      (v) =>
        JUDGED.includes(v.verdict as FieldVerdictKind) ||
        (singleSource && v.verdict === 'single_source'),
    )
    .sort(
      (a, b) =>
        JUDGED_ORDER(a.verdict) - JUDGED_ORDER(b.verdict) ||
        (a.field + a.factKey < b.field + b.factKey ? -1 : 1),
    )
    .slice(0, cfg.maxQuestionsPerVenue)
  if (asked.length === 0) return { skip: 'nothing_to_ask' }

  const refs = new Map<string, EvidenceRef[]>()
  for (const v of asked) {
    const ev = (v.evidence as EvidenceRef[]).filter(
      (e) => e.role !== 'stale' || v.verdict === 'stale',
    )
    refs.set(`${v.field}\u0000${v.factKey}`, ev)
  }
  const ids = [...new Set([...refs.values()].flat().map((e) => e.observationId))]
  const obs: CandidateObs[] = ids.length
    ? await tx
        .select({
          id: observations.id,
          field: observations.field,
          factKey: observations.factKey,
          value: observations.value,
          source: observations.source,
          sourceRef: observations.sourceRef,
          observedAt: observations.observedAt,
          evidenceKey: observations.evidenceKey,
        })
        .from(observations)
        .where(inArray(observations.id, ids))
    : []
  const byId = new Map(obs.map((o) => [o.id, o]))

  const questions: JudgeQuestionInput[] = []
  const evidenceKeys = new Set<string>()
  for (const v of asked) {
    const seen = new Set<string>()
    const candidates = []
    for (const e of refs.get(`${v.field}\u0000${v.factKey}`) ?? []) {
      const o = byId.get(e.observationId)
      if (!o) continue
      if (o.evidenceKey) evidenceKeys.add(o.evidenceKey)
      const key = canonicalJson(o.value)
      if (seen.has(key) || candidates.length >= cfg.maxCandidatesPerQuestion) continue
      seen.add(key)
      candidates.push({
        observationId: o.id,
        value: o.value,
        source: o.source,
        observedAt: o.observedAt.toISOString(),
      })
    }
    if (candidates.length === 0) continue
    questions.push({
      field: v.field as JudgedField,
      factKey: v.factKey,
      reason: v.verdict as FieldVerdictKind,
      candidates,
    })
  }
  if (questions.length === 0) return { skip: 'nothing_to_ask' }
  if (evidenceKeys.size === 0) return { skip: 'no_snapshot' }

  const snaps = await tx
    .select({
      key: crawlSnapshots.key,
      sha256: crawlSnapshots.sha256,
      source: crawlSnapshots.source,
      sourceRef: crawlSnapshots.sourceRef,
      url: crawlSnapshots.url,
      kind: crawlSnapshots.kind,
      contentType: crawlSnapshots.contentType,
      fetchedAt: crawlSnapshots.fetchedAt,
    })
    .from(crawlSnapshots)
    .where(inArray(crawlSnapshots.key, [...evidenceKeys]))
    .orderBy(desc(crawlSnapshots.fetchedAt), asc(crawlSnapshots.key))
    .limit(cfg.maxSnapshotsPerVenue)
  if (snaps.length === 0) return { skip: 'no_snapshot' }
  const snapshots: SnapshotForText[] = snaps.map((s) => ({
    ...s,
    fetchedAt: new Date(s.fetchedAt).toISOString(),
    objectRefs: objectRefsOf(obs, s.key),
  }))
  const allowedPhones = [
    ...new Set(
      questions
        .filter((q) => q.field === 'phone')
        .flatMap((q) => q.candidates.map((c) => String(c.value))),
    ),
  ]
  const names = questions
    .filter((q) => q.field === 'name')
    .flatMap((q) => q.candidates.map((c) => String(c.value)))
  const focus = [
    ...new Set([
      ...(venue.name ? [venue.name] : []),
      ...names,
      ...allowedPhones.map((p) => (p.startsWith('+84') ? `0${p.slice(3)}` : p)),
    ]),
  ]
  return {
    venueName: venue.name || null,
    questions,
    snapshots,
    allowedPhones,
    focus,
    cacheKey: judgeCacheKey({
      model,
      venueName: venue.name || null,
      maxSnapshotChars: cfg.maxSnapshotChars,
      questions,
      snapshots,
    }),
  }
}

const JUDGED_ORDER = (v: string) => (v === 'conflicting' ? 0 : v === 'stale' ? 1 : 2)

/**
 * Reserves an upper bound against today's budget. False when it does not fit: the caller
 * stops (hard stop). The row of the day is created on first use.
 */
export async function reserveBudget(
  db: Database,
  actor: VenueActor,
  day: string,
  amount: { tokens: number; costMicros: number },
  limits: Pick<LlmJudgeConfig, 'dailyTokenBudget' | 'dailyCostMicros'>,
  now: Date,
): Promise<'ok' | 'budget_tokens' | 'budget_cost'> {
  return withVenueWriter(db, actor, async (tx) => {
    await tx.insert(llmJudgeBudgetDays).values({ day, updatedAt: now }).onConflictDoNothing()
    const [row] = await tx
      .select()
      .from(llmJudgeBudgetDays)
      .where(eq(llmJudgeBudgetDays.day, day))
      .for('update')
    if (row!.tokens + amount.tokens > limits.dailyTokenBudget) return 'budget_tokens'
    if (row!.costMicros + amount.costMicros > limits.dailyCostMicros) return 'budget_cost'
    await tx
      .update(llmJudgeBudgetDays)
      .set({
        tokens: sql`${llmJudgeBudgetDays.tokens} + ${amount.tokens}`,
        costMicros: sql`${llmJudgeBudgetDays.costMicros} + ${amount.costMicros}`,
        updatedAt: now,
      })
      .where(eq(llmJudgeBudgetDays.day, day))
    return 'ok'
  })
}

/** Replaces a reservation by what the call really used (also after a failed call). */
export async function settleBudget(
  db: Database,
  actor: VenueActor,
  day: string,
  reserved: { tokens: number; costMicros: number },
  used: { tokens: number; costMicros: number },
  now: Date,
) {
  await withVenueWriter(db, actor, (tx) =>
    tx
      .update(llmJudgeBudgetDays)
      .set({
        tokens: sql`greatest(0, ${llmJudgeBudgetDays.tokens} - ${reserved.tokens} + ${used.tokens})`,
        costMicros: sql`greatest(0, ${llmJudgeBudgetDays.costMicros} - ${reserved.costMicros} + ${used.costMicros})`,
        calls: sql`${llmJudgeBudgetDays.calls} + 1`,
        updatedAt: now,
      })
      .where(eq(llmJudgeBudgetDays.day, day)),
  )
}

const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : 'llm_error'

const usageOf = (e: unknown): JudgeUsage => {
  const u = e && typeof e === 'object' && 'usage' in e ? (e as { usage?: JudgeUsage }).usage : null
  return u ?? { inputTokens: 0, outputTokens: 0 }
}

/** Errors after which another call in this run cannot succeed. */
const FATAL = new Set(['llm_auth', 'llm_not_configured', 'extractor_not_configured'])

/** `judge-haiku-5.5@judge-v1`, written on every observation. */
export function judgeExtractorId(model: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(model)
  const tag = m ? `${m[1]}-${m[2]}${m[3] ? `.${m[3]}` : ''}` : model.replace(/[^\w.-]+/g, '_')
  return `judge-${tag}@${JUDGE_PROMPT_VERSION}`.slice(0, 200)
}

export async function runLlmJudge(
  db: Database,
  actor: VenueActor,
  deps: { model: JudgeModel | null; snapshots: SnapshotTextSource },
  opts: {
    now?: () => Date
    config?: LlmJudgeConfig
    trigger?: string
    signal?: AbortSignal
    /** Judge only these venues (operator re-check, tests). */
    venueIds?: readonly string[]
  } = {},
): Promise<JudgeRunResult> {
  const clock = opts.now ?? (() => new Date())
  const cfg = opts.config ?? DEFAULT_LLM_JUDGE_CONFIG
  const startedAt = clock()
  const model = deps.model
  const availability = model?.availability() ?? {
    enabled: false as const,
    code: 'llm_not_configured',
  }
  const result: JudgeRunResult = {
    runId: '',
    status: 'succeeded',
    stopReason: null,
    errorCode: null,
    venuesConsidered: 0,
    judged: 0,
    calls: 0,
    cacheHits: 0,
    accepted: 0,
    rejected: 0,
    missing: 0,
    skipped: {},
    inputTokens: 0,
    outputTokens: 0,
    costMicros: 0,
  }

  if (!model || !availability.enabled) {
    const [run] = await withVenueWriter(db, actor, (tx) =>
      tx
        .insert(llmJudgeRuns)
        .values({
          status: 'not_configured',
          errorCode: availability.enabled ? 'llm_not_configured' : availability.code,
          provider: model?.provider ?? 'none',
          model: model?.model ?? 'none',
          promptVersion: JUDGE_PROMPT_VERSION,
          trigger: opts.trigger ?? 'job',
          startedAt,
          finishedAt: startedAt,
        })
        .returning({ id: llmJudgeRuns.id }),
    )
    return {
      ...result,
      runId: run!.id,
      status: 'not_configured',
      errorCode: availability.enabled ? 'llm_not_configured' : availability.code,
    }
  }

  const [run] = await withVenueWriter(db, actor, (tx) =>
    tx
      .insert(llmJudgeRuns)
      .values({
        status: 'running',
        provider: model.provider,
        model: model.model,
        promptVersion: JUDGE_PROMPT_VERSION,
        trigger: opts.trigger ?? 'job',
        startedAt,
      })
      .returning({ id: llmJudgeRuns.id }),
  )
  result.runId = run!.id
  const skip = (reason: string) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1
  }

  try {
    const work = opts.venueIds
      ? opts.venueIds.map((venueId) => ({ venueId }))
      : await withVenueWriter(db, actor, (tx) => selectVenues(tx, cfg))
    for (const { venueId } of work) {
      if (opts.signal?.aborted) {
        result.status = 'stopped'
        result.stopReason = 'lease_lost'
        break
      }
      result.venuesConsidered++
      const plan = await withVenueWriter(db, actor, (tx) =>
        venueJudgeWork(tx, venueId, model.model, cfg),
      )
      if ('skip' in plan) {
        skip(plan.skip)
        continue
      }
      const done = await withVenueWriter(db, actor, async (tx) => {
        const [hit] = await tx
          .select({ id: llmJudgeVerdicts.id })
          .from(llmJudgeVerdicts)
          .where(
            and(
              eq(llmJudgeVerdicts.cacheKey, plan.cacheKey),
              eq(llmJudgeVerdicts.venueId, venueId),
            ),
          )
          .limit(1)
        return Boolean(hit)
      })
      if (done) {
        skip('unchanged')
        continue
      }

      const texts: JudgeSnapshot[] = []
      for (const s of plan.snapshots) {
        const raw = await deps.snapshots.text(s, {
          allowedPhones: plan.allowedPhones,
          focus: plan.focus,
          maxChars: cfg.maxSnapshotChars,
        })
        if (!raw) continue
        const text = maskPhones(raw, plan.allowedPhones).slice(0, cfg.maxSnapshotChars)
        if (text.trim()) texts.push({ ...s, text })
      }
      if (texts.length === 0) {
        skip('no_snapshot_text')
        continue
      }
      const request = buildJudgeRequest({
        venueName: plan.venueName,
        questions: plan.questions,
        snapshots: texts,
      })

      const [cached] = await withVenueWriter(db, actor, (tx) =>
        tx.select().from(llmJudgeCache).where(eq(llmJudgeCache.key, plan.cacheKey)),
      )
      let output: unknown
      let judgedAt: Date
      if (cached) {
        result.cacheHits++
        output = cached.response
        judgedAt = new Date(cached.createdAt)
      } else {
        const prompt: JudgePrompt = {
          system: JUDGE_SYSTEM_PROMPT,
          user: judgeUserPrompt(request),
          maxOutputTokens: cfg.maxOutputTokens,
        }
        const est = estimateJudgeTokens(prompt, cfg.maxOutputTokens)
        const reserved = {
          tokens: est,
          costMicros: costMicros(cfg, model.model, {
            inputTokens: est - cfg.maxOutputTokens,
            outputTokens: cfg.maxOutputTokens,
          }),
        }
        const day = localDay(clock(), cfg.timezone)
        const ok = await reserveBudget(db, actor, day, reserved, cfg, clock())
        if (ok !== 'ok') {
          result.status = 'stopped'
          result.stopReason = ok
          break
        }
        result.calls++
        let usage: JudgeUsage
        try {
          const r = await model.judge(prompt)
          output = r.output
          usage = r.usage
        } catch (e) {
          usage = usageOf(e)
          const used = usage.inputTokens + usage.outputTokens
          const cost = costMicros(cfg, model.model, usage)
          await settleBudget(db, actor, day, reserved, { tokens: used, costMicros: cost }, clock())
          result.inputTokens += usage.inputTokens
          result.outputTokens += usage.outputTokens
          result.costMicros += cost
          const code = errorCode(e)
          skip(`error:${code}`)
          if (FATAL.has(code)) {
            result.status = 'failed'
            result.errorCode = code
            break
          }
          continue
        }
        const cost = costMicros(cfg, model.model, usage)
        await settleBudget(
          db,
          actor,
          day,
          reserved,
          { tokens: usage.inputTokens + usage.outputTokens, costMicros: cost },
          clock(),
        )
        result.inputTokens += usage.inputTokens
        result.outputTokens += usage.outputTokens
        result.costMicros += cost
        judgedAt = clock()
        await withVenueWriter(db, actor, (tx) =>
          tx
            .insert(llmJudgeCache)
            .values({
              key: plan.cacheKey,
              promptVersion: JUDGE_PROMPT_VERSION,
              model: model.model,
              response: (output ?? null) as object,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              createdAt: judgedAt,
            })
            .onConflictDoNothing(),
        )
      }

      const counts = await recordJudgement(db, actor, {
        runId: result.runId,
        venueId,
        cacheKey: plan.cacheKey,
        request,
        output,
        judgedAt,
        model: model.model,
        cfg,
        now: clock(),
      })
      result.judged++
      result.accepted += counts.accepted
      result.rejected += counts.rejected
      result.missing += counts.missing
    }
  } catch (e) {
    result.status = 'failed'
    result.errorCode = errorCode(e)
  }

  await withVenueWriter(db, actor, (tx) =>
    tx
      .update(llmJudgeRuns)
      .set({
        status: result.status,
        stopReason: result.stopReason,
        errorCode: result.errorCode,
        venuesConsidered: result.venuesConsidered,
        calls: result.calls,
        cacheHits: result.cacheHits,
        accepted: result.accepted,
        rejected: result.rejected,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costMicros: result.costMicros,
        finishedAt: clock(),
      })
      .where(eq(llmJudgeRuns.id, result.runId)),
  )
  return result
}

/**
 * Validates one answer and stores it: every answer in the append-only log, accepted
 * supported/contradicted/outdated answers as `llm_assessment` observations (idempotent: the
 * observation's time is when the answer was produced, so a cached answer replayed later
 * maps to the same row), then recomputes the venue. One transaction.
 */
export async function recordJudgement(
  db: Database,
  actor: VenueActor,
  input: {
    runId: string
    venueId: string
    cacheKey: string
    request: JudgeRequest
    output: unknown
    judgedAt: Date
    model: string
    cfg: LlmJudgeConfig
    now: Date
  },
): Promise<{ accepted: number; rejected: number; missing: number }> {
  const v = validateJudgeResponse(input.request, input.output, input.cfg)
  const extractor = judgeExtractorId(input.model)
  return withVenueWriter(db, actor, async (tx) => {
    // Serializes with a concurrent run judging the same venue: the log is written once.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`llm_judge:${input.venueId}`}))`)
    const [again] = await tx
      .select({ id: llmJudgeVerdicts.id })
      .from(llmJudgeVerdicts)
      .where(
        and(
          eq(llmJudgeVerdicts.cacheKey, input.cacheKey),
          eq(llmJudgeVerdicts.venueId, input.venueId),
        ),
      )
      .limit(1)
    if (again) return { accepted: 0, rejected: 0, missing: 0 }

    for (const a of v.accepted) {
      let observationId: string | null = null
      if (a.answer !== 'not_enough_evidence' && a.candidate) {
        const sourceRef = `llm-judge:${input.cacheKey.slice(0, 32)}:${a.questionId}`
        const value = a.candidate.value
        const inserted = await tx
          .insert(observations)
          .values({
            venueId: input.venueId,
            field: a.field,
            factKey: a.factKey,
            value,
            valueHash: valueHashOf(value),
            source: 'llm_assessment',
            sourceRef,
            sourceFamily: sourceFamily('llm_assessment', sourceRef),
            observedAt: input.judgedAt,
            fetchedAt: input.judgedAt,
            evidenceKey: a.quotes[0]?.snapshotKey ?? null,
            evidenceHash: null,
            extractor,
            extractorConfidence: a.confidence,
            weight: 1,
            assessment: a.answer,
          })
          .onConflictDoNothing()
          .returning({ id: observations.id })
        observationId = inserted[0]?.id ?? null
        if (!observationId) {
          const [existing] = await tx
            .select({ id: observations.id })
            .from(observations)
            .where(
              and(
                eq(observations.source, 'llm_assessment'),
                eq(observations.sourceRef, sourceRef),
                eq(observations.field, a.field),
                eq(observations.observedAt, input.judgedAt),
              ),
            )
          observationId = existing?.id ?? null
        }
      }
      await tx.insert(llmJudgeVerdicts).values({
        runId: input.runId,
        venueId: input.venueId,
        field: a.field,
        factKey: a.factKey,
        cacheKey: input.cacheKey,
        candidateObservationId: a.candidate?.observationId ?? null,
        answer: a.answer,
        confidence: a.confidence,
        quotes: a.quotes,
        accepted: true,
        rejectionReason: null,
        observationId,
        createdAt: input.now,
      })
    }
    for (const r of v.rejected) {
      // An answer to a question we never asked has nothing to attach to: counted only.
      if (!r.field) continue
      await tx.insert(llmJudgeVerdicts).values({
        runId: input.runId,
        venueId: input.venueId,
        field: r.field,
        factKey: r.factKey,
        cacheKey: input.cacheKey,
        candidateObservationId: r.candidate?.observationId ?? null,
        answer: r.answer,
        confidence: r.confidence,
        quotes: r.quotes,
        accepted: false,
        rejectionReason: r.reason,
        observationId: null,
        createdAt: input.now,
      })
    }
    if (v.accepted.some((a) => a.answer !== 'not_enough_evidence')) {
      await recomputeVenue(tx, input.venueId, input.now)
    }
    return {
      accepted: v.accepted.length,
      rejected: v.rejected.length,
      missing: v.missing.length,
    }
  })
}

export type JudgeRunView = {
  id: string
  status: JudgeRunStatus | 'running'
  stopReason: string | null
  errorCode: string | null
  provider: string
  model: string
  promptVersion: string
  trigger: string
  venuesConsidered: number
  calls: number
  cacheHits: number
  accepted: number
  rejected: number
  inputTokens: number
  outputTokens: number
  costMicros: number
  startedAt: string
  finishedAt: string | null
}

/** The judge's run log, newest first. */
export async function listJudgeRuns(
  db: Database,
  opts: { limit?: number; before?: string } = {},
): Promise<{ items: JudgeRunView[]; nextCursor: string | null }> {
  const limit = opts.limit ?? 20
  const rows = await withOpsRole(db, 'scm_ops_reader', (tx) =>
    tx
      .select()
      .from(llmJudgeRuns)
      .where(opts.before ? lt(llmJudgeRuns.id, opts.before) : undefined)
      .orderBy(desc(llmJudgeRuns.id))
      .limit(limit + 1),
  )
  const items = rows.slice(0, limit).map((r) => ({
    id: r.id,
    status: r.status as JudgeRunView['status'],
    stopReason: r.stopReason,
    errorCode: r.errorCode,
    provider: r.provider,
    model: r.model,
    promptVersion: r.promptVersion,
    trigger: r.trigger,
    venuesConsidered: r.venuesConsidered,
    calls: r.calls,
    cacheHits: r.cacheHits,
    accepted: r.accepted,
    rejected: r.rejected,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    costMicros: Number(r.costMicros),
    startedAt: new Date(r.startedAt).toISOString(),
    finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null,
  }))
  return { items, nextCursor: rows.length > limit ? items[items.length - 1]!.id : null }
}

export type JudgeBudgetView = {
  day: string
  timezone: string
  tokensUsed: number
  tokenLimit: number
  costMicrosUsed: number
  costMicrosLimit: number
  calls: number
  exhausted: boolean
}

/** Today's budget (local day) and its use. */
export async function getJudgeBudget(
  db: Database,
  opts: { now?: Date; config?: LlmJudgeConfig } = {},
): Promise<JudgeBudgetView> {
  const cfg = opts.config ?? DEFAULT_LLM_JUDGE_CONFIG
  const day = localDay(opts.now ?? new Date(), cfg.timezone)
  const [row] = await withOpsRole(db, 'scm_ops_reader', (tx) =>
    tx.select().from(llmJudgeBudgetDays).where(eq(llmJudgeBudgetDays.day, day)),
  )
  const tokens = Number(row?.tokens ?? 0)
  const cost = Number(row?.costMicros ?? 0)
  return {
    day,
    timezone: cfg.timezone,
    tokensUsed: tokens,
    tokenLimit: cfg.dailyTokenBudget,
    costMicrosUsed: cost,
    costMicrosLimit: cfg.dailyCostMicros,
    calls: row?.calls ?? 0,
    exhausted: tokens >= cfg.dailyTokenBudget || cost >= cfg.dailyCostMicros,
  }
}
