/**
 * Crawl-only verification (ADR 0045) on a real Postgres (PGlite) with the real migrations,
 * roles and RLS: verdicts written on every recompute, the LLM judge with a fake model
 * (recorded answers), its budget, cache and run log, per-source accuracy and the operator's
 * prior decisions, and the grants of the new tables.
 */
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  DEFAULT_LLM_JUDGE_CONFIG,
  DEFAULT_SOURCE_ACCURACY_CONFIG,
  decidePriorProposal,
  evaluateJudgeOnGolden,
  getJudgeBudget,
  getVenueVerdicts,
  judgeExtractorId,
  listJudgeRuns,
  listPriorProposals,
  listSourceAccuracy,
  listVenuesByVerdict,
  localDay,
  rebuildAppliedPriors,
  recordPriorProposals,
  refreshSourceAccuracy,
  reserveBudget,
  runLlmJudge,
  selectVenuesToJudge,
  venueEvidence,
  venueJudgeWork,
  verdictDistribution,
  type JudgeModel,
  type JudgePrompt,
  type SnapshotTextSource,
} from '../src/crawl-verification'
import { venueCoverage } from '../src/db/crawl-coverage-schema'
import { crawlSnapshots } from '../src/db/crawler-schema'
import { llmJudgeCache, llmJudgeRuns, llmJudgeVerdicts } from '../src/db/crawl-verification-schema'
import { venuePages } from '../src/db/seo-schema'
import { observations, venues } from '../src/db/venue-schema'
import { withOpsRole } from '../src/ops/repository/tx'
import { mergeInTx } from '../src/venue-resolution/repository/merges'
import { DEFAULT_VENUE_TRUTH_CONFIG, priorOf } from '../src/venue-truth/domain'
import {
  ingestCandidate,
  recomputeVenueTruth,
  recordVenueObservations,
  withVenueWriter,
  type VenueActor,
} from '../src/venue-truth'
import { createTestDb, type TestDb } from './helpers/db'

const NOW = new Date('2026-12-10T05:00:00Z')
const DAY = 86_400_000
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY)
const service: VenueActor = { kind: 'service', id: 'verification-test' }
const operator: VenueActor = { kind: 'operator', id: 'op-1' }

const PHONE_OSM = '+84901234567'
const PHONE_DIR = '+84907654321'

let t: TestDb
let place = 0

beforeAll(async () => {
  t = await createTestDb()
}, 120_000)
afterAll(async () => {
  await t?.close()
})

/** Snapshot texts the fake reader serves, by snapshot key. */
const texts = new Map<string, string>()

async function snapshot(key: string, source: string, sourceRef: string, text: string) {
  texts.set(key, text)
  await t.db.insert(crawlSnapshots).values({
    key,
    source,
    sourceRef,
    url: sourceRef.startsWith('http') ? sourceRef : null,
    kind: 'html',
    contentType: 'text/html',
    byteSize: text.length,
    sha256: key.padEnd(64, '0').slice(0, 64),
    fetchedAt: daysAgo(3),
  })
}

/**
 * A venue OSM lists with one phone and a directory lists with another (conflicting phone,
 * corroborated name), each observation citing its stored snapshot.
 */
async function conflictingVenue(name: string) {
  place++
  const at = { lat: 10 + place * 0.05, lng: 106.5, accuracyM: 20 }
  const osmRef = `way/${5000 + place}`
  const dirRef = `https://dir${place}.example.vn/san/${place}`
  const osmKey = `snap-osm-${place}`
  const dirKey = `snap-dir-${place}`
  await snapshot(osmKey, 'osm', osmRef, `name=${name}\nphone=0901 234 567\nleisure=pitch`)
  await snapshot(
    dirKey,
    'directory_site',
    dirRef,
    `${name}. Hotline dat san: 0907 654 321. Gia san 7: 500.000d/gio. Goi ca nhan 0988 111 222.`,
  )
  const meta = (source: 'osm' | 'directory_site', sourceRef: string, key: string, d: number) => ({
    source,
    sourceRef,
    observedAt: daysAgo(d).toISOString(),
    fetchedAt: daysAgo(d).toISOString(),
    evidenceKey: key,
    extractor: 'test',
    extractorConfidence: 0.8,
  })
  const r = await ingestCandidate(
    t.db,
    service,
    {
      source: 'osm',
      sourceRef: osmRef,
      fetchedAt: daysAgo(20).toISOString(),
      observations: [
        { ...meta('osm', osmRef, osmKey, 20), field: 'name', value: name },
        { ...meta('osm', osmRef, osmKey, 20), field: 'location', value: at },
        { ...meta('osm', osmRef, osmKey, 20), field: 'phone', value: PHONE_OSM },
        { ...meta('osm', osmRef, osmKey, 20), field: 'status', value: 'open' },
      ],
    },
    { now: daysAgo(20) },
  )
  const venueId = r.venueId!
  await recordVenueObservations(
    t.db,
    service,
    venueId,
    [
      { ...meta('directory_site', dirRef, dirKey, 5), field: 'name', value: name },
      { ...meta('directory_site', dirRef, dirKey, 5), field: 'phone', value: PHONE_DIR },
      { ...meta('directory_site', dirRef, dirKey, 5), field: 'status', value: 'closed' },
    ],
    { now: daysAgo(5) },
  )
  return { venueId, osmKey, dirKey, name }
}

const reader: SnapshotTextSource = {
  async text(s) {
    return texts.get(s.key) ?? null
  },
}

type Answer = {
  question: string
  candidate: string | null
  verdict: string
  confidence: number
  quotes: { snapshot: string; text: string }[]
}

/** A model that answers from a function of the prompt (recorded-style answers). */
function fakeModel(
  answer: (p: JudgePrompt) => { answers: Answer[] } | Error,
  model = 'claude-haiku-5-5',
) {
  const prompts: JudgePrompt[] = []
  const m: JudgeModel & { prompts: JudgePrompt[] } = {
    provider: 'anthropic',
    model,
    prompts,
    availability: () => ({ enabled: true }),
    async judge(p) {
      prompts.push(p)
      const out = answer(p)
      if (out instanceof Error) throw out
      return { output: out, usage: { inputTokens: 2_000, outputTokens: 300 } }
    },
  }
  return m
}

/** Question and candidate ids by field and value, read from the prompt the model saw. */
function idsIn(user: string) {
  const q = (field: string) => new RegExp(`\\[(q\\d+)\\] ${field}`).exec(user)?.[1] ?? null
  const c = (rendered: string) =>
    new RegExp(`\\[(c\\d+)\\] ${rendered.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).exec(
      user,
    )?.[1] ?? null
  const s = (needle: string) => {
    for (const m of user.matchAll(/\[(s\d+)\][^\n]*\n<<<\n([\s\S]*?)\n>>>/g)) {
      if (m[2]!.includes(needle)) return m[1]!
    }
    return null
  }
  return { q, c, s }
}

/** Says the directory's phone is right, quoting the directory snapshot. */
const supportsDirectoryPhone = (p: JudgePrompt) => {
  const ids = idsIn(p.user)
  return {
    answers: [
      {
        question: ids.q('phone')!,
        candidate: ids.c('phone 0907654321')!,
        verdict: 'supported',
        confidence: 0.9,
        quotes: [{ snapshot: ids.s('Hotline')!, text: 'Hotline dat san: 0907 654 321' }],
      },
      {
        question: ids.q('status')!,
        candidate: ids.c('status closed')!,
        verdict: 'supported',
        confidence: 0.95,
        // Not in any snapshot: rejected.
        quotes: [{ snapshot: ids.s('Hotline')!, text: 'The pitch has closed for good' }],
      },
    ],
  }
}

const cfg = { ...DEFAULT_LLM_JUDGE_CONFIG }

describe('corroboration verdicts', () => {
  test('written on every recompute; readable by operators; merged and unknown ids', async () => {
    const v = await conflictingVenue('Arena Verdict')
    const view = await getVenueVerdicts(t.db, v.venueId)
    const by = Object.fromEntries(view.verdicts.map((x) => [x.field, x]))
    expect(by.existence).toMatchObject({ verdict: 'corroborated', families: 2 })
    expect(by.name).toMatchObject({ verdict: 'corroborated', families: 2 })
    expect(by.phone).toMatchObject({ verdict: 'conflicting', rivalFamilies: 1 })
    expect(by.status).toMatchObject({ verdict: 'conflicting' })
    expect(by.location).toMatchObject({ verdict: 'single_source' })
    expect(by.phone!.evidence.map((e) => e.role).sort()).toEqual(['rival', 'support'])
    expect(view.judgements).toEqual([])

    const dist = await verdictDistribution(t.db)
    expect(dist).toContainEqual({ field: 'phone', verdict: 'conflicting', facts: 1, venues: 1 })
    const page = await listVenuesByVerdict(t.db, { field: 'phone', verdict: 'conflicting' })
    expect(page.items.map((i) => i.venueId)).toContain(v.venueId)

    await expect(
      getVenueVerdicts(t.db, '01890000-0000-7000-8000-000000000000'),
    ).rejects.toMatchObject({
      problemCode: 'venue_not_found',
      code: 'not_found',
    })
  })

  test('the venue evidence iterator yields observations with their snapshots', async () => {
    const v = await conflictingVenue('Arena Evidence')
    const items = []
    for await (const e of venueEvidence(t.db, service, { venueIds: [v.venueId] })) items.push(e)
    expect(items).toHaveLength(1)
    expect(items[0]!.snapshots.map((s) => s.key).sort()).toEqual([v.dirKey, v.osmKey].sort())
    expect(items[0]!.snapshots.every((s) => s.objectRefs?.join() === s.sourceRef)).toBe(true)
    expect(items[0]!.observations.every((o) => 'evidenceHash' in o)).toBe(true)
    expect(items[0]!.observations.length).toBeGreaterThanOrEqual(7)
  })

  test('a venue brings the evidence of the venues merged into it', async () => {
    const kept = await conflictingVenue('Arena Kept')
    const gone = await conflictingVenue('Arena Gone')
    await withVenueWriter(t.db, service, (tx) =>
      mergeInTx(tx, {
        fromVenueId: gone.venueId,
        intoVenueId: kept.venueId,
        pairId: null,
        reason: 'operator',
        actor: service,
        score: null,
        matcherVersion: null,
        now: NOW,
      }),
    )
    const ids = [kept.venueId, gone.venueId]
    const items = []
    for await (const e of venueEvidence(t.db, service, { venueIds: ids })) items.push(e)
    expect(items.map((i) => i.venueId)).toEqual([kept.venueId])
    expect(items[0]!.snapshots.map((s) => s.key).sort()).toEqual(
      [kept.dirKey, kept.osmKey, gone.dirKey, gone.osmKey].sort(),
    )
  })
})

describe('LLM judge', () => {
  test('without a model: one not_configured run, nothing else changes', async () => {
    const r = await runLlmJudge(
      t.db,
      service,
      { model: null, snapshots: reader },
      { now: () => NOW, config: cfg },
    )
    expect(r).toMatchObject({ status: 'not_configured', errorCode: 'llm_not_configured', calls: 0 })
    const disabled = fakeModel(() => ({ answers: [] }))
    disabled.availability = () => ({ enabled: false, code: 'llm_not_configured' })
    const r2 = await runLlmJudge(
      t.db,
      service,
      { model: disabled, snapshots: reader },
      { now: () => NOW, config: cfg },
    )
    expect(r2.status).toBe('not_configured')
    expect(disabled.prompts).toEqual([])
    const runs = await listJudgeRuns(t.db, { limit: 2 })
    expect(runs.items[0]).toMatchObject({
      status: 'not_configured',
      errorCode: 'llm_not_configured',
      finishedAt: expect.any(String),
    })
  })

  test('accepts exact quotes into llm_assessment observations, logs rejections, never closes', async () => {
    const v = await conflictingVenue('Arena Judge')
    const before = await getVenueVerdicts(t.db, v.venueId)
    const model = fakeModel(supportsDirectoryPhone)
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId], trigger: 'test' },
    )
    expect(r).toMatchObject({ status: 'succeeded', judged: 1, calls: 1, accepted: 1, rejected: 1 })
    expect(r.inputTokens).toBe(2_000)
    expect(r.costMicros).toBe(Math.ceil((2_000 * 100_000 + 300 * 500_000) / 1_000_000))

    // The prompt carried both snapshots and no foreign phone number.
    const prompt = model.prompts[0]!.user
    expect(prompt).toContain('Hotline dat san: 0907 654 321')
    expect(prompt).toContain('[phone]')
    expect(prompt).not.toContain('0988 111 222')

    const view = await getVenueVerdicts(t.db, v.venueId)
    const phone = view.verdicts.find((x) => x.field === 'phone')!
    // The judge breaks the tie toward the directory's number, but sources still disagree.
    expect(phone).toMatchObject({ verdict: 'conflicting', value: PHONE_DIR })
    expect(phone.judge).toMatchObject({
      assessment: 'supported',
      value: PHONE_DIR,
      confidence: 0.9,
    })
    expect(view.judgements.map((j) => [j.field, j.accepted, j.rejectionReason]).sort()).toEqual([
      ['phone', true, null],
      ['status', false, 'quote_not_found'],
    ])
    const accepted = view.judgements.find((j) => j.accepted)!
    expect(accepted.quotes).toEqual([
      { snapshotKey: v.dirKey, text: 'Hotline dat san: 0907 654 321' },
    ])

    const [obs] = await t.db
      .select()
      .from(observations)
      .where(sql`${observations.id} = ${accepted.observationId}`)
    expect(obs).toMatchObject({
      source: 'llm_assessment',
      assessment: 'supported',
      field: 'phone',
      value: PHONE_DIR,
      evidenceKey: v.dirKey,
      extractor: judgeExtractorId('claude-haiku-5-5'),
      extractorConfidence: 0.9,
    })
    expect(judgeExtractorId('claude-haiku-5-5')).toBe('judge-haiku-5.5@judge-v2')
    expect(judgeExtractorId('gpt-x/mini')).toBe('judge-gpt-x_mini@judge-v2')
    // Status untouched by the judge.
    expect(view.status).toBe(before.status)

    // A second run asks nothing: the same request was judged for this venue.
    const again = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId] },
    )
    expect(again).toMatchObject({ calls: 0, judged: 0, skipped: { unchanged: 1 } })
    expect(model.prompts).toHaveLength(1)

    const budget = await getJudgeBudget(t.db, { now: NOW, config: cfg })
    expect(budget).toMatchObject({
      day: localDay(NOW, cfg.timezone),
      tokensUsed: 2_300,
      calls: 1,
      exhausted: false,
    })
  })

  test('a judge that supports "closed" with a real quote still never closes the venue', async () => {
    const v = await conflictingVenue('Arena Closure')
    const statusBefore = (await getVenueVerdicts(t.db, v.venueId)).status
    texts.set(v.dirKey, `${texts.get(v.dirKey)} San da dong cua vinh vien tu thang 10.`)
    const model = fakeModel((p) => {
      const ids = idsIn(p.user)
      return {
        answers: [
          {
            question: ids.q('status')!,
            candidate: ids.c('status closed')!,
            verdict: 'supported',
            confidence: 0.99,
            quotes: [{ snapshot: ids.s('dong cua')!, text: 'San da dong cua vinh vien' }],
          },
          {
            question: ids.q('status')!,
            candidate: ids.c('status open')!,
            verdict: 'outdated',
            confidence: 0.99,
            quotes: [{ snapshot: ids.s('dong cua')!, text: 'San da dong cua vinh vien' }],
          },
        ],
      }
    })
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId] },
    )
    expect(r).toMatchObject({ accepted: 1, rejected: 1 })
    const after = await getVenueVerdicts(t.db, v.venueId)
    expect(after.status).toBe(statusBefore)
    expect(after.status).not.toMatch(/closed/)
    await recomputeVenueTruth(t.db, service, { now: NOW })
    expect((await getVenueVerdicts(t.db, v.venueId)).status).toBe(statusBefore)
  })

  test('a stored answer is reused (cache hit) without a call', async () => {
    const v = await conflictingVenue('Arena Cache')
    const work = await withVenueWriter(t.db, service, (tx) =>
      venueJudgeWork(tx, v.venueId, 'claude-haiku-5-5', cfg),
    )
    if ('skip' in work) throw new Error(work.skip)
    // Each snapshot carries the venue's own references inside it (here: the document's own).
    expect(work.snapshots.every((s) => s.objectRefs?.join() === s.sourceRef)).toBe(true)
    // A crash after the call: the answer is cached, the verdicts were never written.
    await t.db.insert(llmJudgeCache).values({
      key: work.cacheKey,
      promptVersion: 'judge-v1',
      model: 'claude-haiku-5-5',
      response: { answers: [] },
      inputTokens: 1,
      outputTokens: 1,
      createdAt: daysAgo(1),
    })
    const model = fakeModel(() => new Error('must not be called'))
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId] },
    )
    expect(r).toMatchObject({ cacheHits: 1, calls: 0, judged: 1, missing: expect.any(Number) })
    expect(r.missing).toBeGreaterThan(0)
  })

  test('the daily budget is a hard stop before any call', async () => {
    const v = await conflictingVenue('Arena Budget')
    const model = fakeModel(supportsDirectoryPhone)
    const tight = { ...cfg, dailyTokenBudget: 100 }
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: tight, venueIds: [v.venueId] },
    )
    expect(r).toMatchObject({ status: 'stopped', stopReason: 'budget_tokens', calls: 0 })
    expect(model.prompts).toEqual([])
    const cheap = { ...cfg, dailyCostMicros: 1 }
    const r2 = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: cheap, venueIds: [v.venueId] },
    )
    expect(r2).toMatchObject({ status: 'stopped', stopReason: 'budget_cost' })
    expect(model.prompts).toEqual([])
    const runs = await listJudgeRuns(t.db, { limit: 1 })
    expect(runs.items[0]).toMatchObject({ status: 'stopped', stopReason: 'budget_cost' })
  })

  test('concurrent reservations never overspend the day', async () => {
    const day = '2026-01-01'
    const limits = { dailyTokenBudget: 1_000, dailyCostMicros: 1_000_000 }
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        reserveBudget(t.db, service, day, { tokens: 300, costMicros: 1 }, limits, NOW),
      ),
    )
    expect(results.filter((x) => x === 'ok')).toHaveLength(3)
    expect(results.filter((x) => x === 'budget_tokens')).toHaveLength(3)
  })

  test('model errors: a transient one skips the venue, a fatal one fails the run', async () => {
    const v = await conflictingVenue('Arena Errors')
    const transient = fakeModel(() =>
      Object.assign(new Error('x'), {
        code: 'llm_unavailable',
        usage: { inputTokens: 10, outputTokens: 0 },
      }),
    )
    const r = await runLlmJudge(
      t.db,
      service,
      { model: transient, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId] },
    )
    expect(r).toMatchObject({
      status: 'succeeded',
      calls: 1,
      inputTokens: 10,
      skipped: { 'error:llm_unavailable': 1 },
    })
    const fatal = fakeModel(() => Object.assign(new Error('x'), { code: 'llm_auth' }))
    const r2 = await runLlmJudge(
      t.db,
      service,
      { model: fatal, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId] },
    )
    expect(r2).toMatchObject({ status: 'failed', errorCode: 'llm_auth' })
    const weird = fakeModel(() => new Error('no code'))
    const r3 = await runLlmJudge(
      t.db,
      service,
      { model: weird, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId] },
    )
    expect(r3.skipped).toMatchObject({ 'error:llm_error': 1 })
  })

  test('a lost lease stops the run between venues', async () => {
    const v = await conflictingVenue('Arena Lease')
    const ac = new AbortController()
    ac.abort()
    const r = await runLlmJudge(
      t.db,
      service,
      { model: fakeModel(supportsDirectoryPhone), snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId], signal: ac.signal },
    )
    expect(r).toMatchObject({ status: 'stopped', stopReason: 'lease_lost', venuesConsidered: 0 })
  })

  test('venues without snapshot text or without questions are skipped with a reason', async () => {
    const v = await conflictingVenue('Arena Notext')
    texts.delete(v.osmKey)
    texts.delete(v.dirKey)
    const r = await runLlmJudge(
      t.db,
      service,
      { model: fakeModel(supportsDirectoryPhone), snapshots: reader },
      {
        now: () => NOW,
        config: cfg,
        venueIds: [v.venueId, '01890000-0000-7000-8000-000000000001'],
      },
    )
    expect(r.skipped).toMatchObject({ no_snapshot_text: 1, venue_missing: 1 })
  })

  test('the selection picks venues with conflicts first and skips merged ones', async () => {
    const v = await conflictingVenue('Arena Select')
    const model = fakeModel(() => ({ answers: [] }))
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: { ...cfg, maxVenuesPerRun: 500 } },
    )
    expect(r.venuesConsidered).toBeGreaterThan(0)
    expect(model.prompts.some((p) => p.user.includes('Arena Select'))).toBe(true)
    // Merged away: never selected again.
    const [other] = await t.db
      .select({ id: venues.id })
      .from(venues)
      .where(sql`${venues.id} <> ${v.venueId}`)
      .limit(1)
    await t.db
      .update(venues)
      .set({ mergedIntoId: other!.id })
      .where(sql`${venues.id} = ${v.venueId}`)
    const model2 = fakeModel(() => ({ answers: [] }))
    await runLlmJudge(
      t.db,
      service,
      { model: model2, snapshots: reader },
      { now: () => NOW, config: { ...cfg, maxVenuesPerRun: 500 } },
    )
    expect(model2.prompts.some((p) => p.user.includes('Arena Select'))).toBe(false)
  })

  test('two runs judging one venue at once write its answers once', async () => {
    const v = await conflictingVenue('Arena Race')
    const m1 = fakeModel(supportsDirectoryPhone)
    const m2 = fakeModel(supportsDirectoryPhone)
    await Promise.all([
      runLlmJudge(
        t.db,
        service,
        { model: m1, snapshots: reader },
        { now: () => NOW, config: cfg, venueIds: [v.venueId] },
      ),
      runLlmJudge(
        t.db,
        service,
        { model: m2, snapshots: reader },
        { now: () => NOW, config: cfg, venueIds: [v.venueId] },
      ),
    ])
    const rows = await t.db
      .select()
      .from(llmJudgeVerdicts)
      .where(sql`${llmJudgeVerdicts.venueId} = ${v.venueId}`)
    expect(rows).toHaveLength(2)
    const llmObs = await t.db
      .select()
      .from(observations)
      .where(
        sql`${observations.venueId} = ${v.venueId} and ${observations.source} = 'llm_assessment'`,
      )
    expect(llmObs).toHaveLength(1)
  })
})

/** A fake clock for pacing: sleeping advances it, and every wait is recorded. */
function fakeTime() {
  let ms = 0
  const sleeps: number[] = []
  return {
    sleeps,
    elapsed: () => ms,
    sleep: async (d: number) => {
      sleeps.push(d)
      ms += d
    },
  }
}

const rateLimited = (retryAfterMs: number | null = null) =>
  Object.assign(new Error('429'), { code: 'llm_rate_limited', retryAfterMs })

/** A model that plays a script of outcomes, one per call; `ok` (and after it) answers. */
function scriptedModel(
  script: ('ok' | Error)[],
  answer: (p: JudgePrompt) => { answers: Answer[] } = () => ({ answers: [] }),
  model = 'nvidia/nemotron-3.5-super-vl:free',
) {
  let i = 0
  return fakeModel((p) => {
    const step = script[i++] ?? 'ok'
    return step === 'ok' ? answer(p) : step
  }, model)
}

const PACED = { minCallIntervalMs: 3_500, maxConsecutiveRateLimits: 3, maxRetryAfterMs: 60_000 }

describe('LLM judge pacing and rate limits', () => {
  test('calls are spaced by the minimum interval; cache hits and skips are not', async () => {
    const a = await conflictingVenue('Arena Pace A')
    const b = await conflictingVenue('Arena Pace B')
    const time = fakeTime()
    const model = scriptedModel([])
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      {
        now: () => NOW,
        config: cfg,
        venueIds: [a.venueId, '01890000-0000-7000-8000-000000000002', b.venueId],
        pacing: PACED,
        ...time,
      },
    )
    expect(r).toMatchObject({ status: 'succeeded', calls: 2, judged: 2, rateLimited: 0 })
    expect(time.sleeps).toEqual([3_500])
    expect(r.waitedMs).toBe(3_500)
    // A free model costs nothing; its tokens still count against the daily token budget.
    expect(r.costMicros).toBe(0)
    expect(r.inputTokens).toBe(4_000)
  })

  test('a daily cap (long Retry-After) stops the run; unjudged venues wait for the next run', async () => {
    const vs = [
      await conflictingVenue('Arena Cap A'),
      await conflictingVenue('Arena Cap B'),
      await conflictingVenue('Arena Cap C'),
    ]
    const ids = vs.map((v) => v.venueId)
    const time = fakeTime()
    const sixHours = 6 * 3_600_000
    const capped = scriptedModel(
      ['ok', rateLimited(sixHours), rateLimited(sixHours), rateLimited(sixHours), 'ok'],
      supportsDirectoryPhone,
    )
    const r = await runLlmJudge(
      t.db,
      service,
      { model: capped, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: ids, pacing: PACED, ...time },
    )
    expect(r).toMatchObject({
      status: 'stopped',
      stopReason: 'rate_limited',
      calls: 4,
      rateLimited: 3,
      judged: 1,
      venuesConsidered: 2,
    })
    // Rate-limited calls are retried on the same venue (paced), never counted as its error.
    expect(r.skipped).toEqual({})
    expect(time.sleeps).toEqual([3_500, 3_500, 3_500])
    const run = await t.db
      .select()
      .from(llmJudgeRuns)
      .where(sql`${llmJudgeRuns.id} = ${r.runId}`)
    expect(run[0]).toMatchObject({ status: 'stopped', stopReason: 'rate_limited', calls: 4 })
    // Only the first venue is judged: the others have no verdict and no cached answer.
    const judged = await t.db
      .select({ venueId: llmJudgeVerdicts.venueId })
      .from(llmJudgeVerdicts)
      .where(sql`${llmJudgeVerdicts.venueId} in (${sql.join(ids, sql`, `)})`)
    expect(new Set(judged.map((j) => j.venueId))).toEqual(new Set([ids[0]]))

    // The next run (the provider's cap reset) judges the rest and skips the first.
    const next = await runLlmJudge(
      t.db,
      service,
      { model: scriptedModel([], supportsDirectoryPhone), snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: ids, pacing: PACED, ...fakeTime() },
    )
    expect(next).toMatchObject({ status: 'succeeded', judged: 2, skipped: { unchanged: 1 } })
  })

  test('a short Retry-After is honoured once per streak, then the run stops', async () => {
    const v = await conflictingVenue('Arena Retry')
    const time = fakeTime()
    const recovers = scriptedModel([
      rateLimited(20_000),
      rateLimited(20_000),
      rateLimited(20_000),
      'ok',
    ])
    const r = await runLlmJudge(
      t.db,
      service,
      { model: recovers, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [v.venueId], pacing: PACED, ...time },
    )
    expect(r).toMatchObject({ status: 'succeeded', calls: 4, rateLimited: 3, judged: 1 })
    expect(time.sleeps).toEqual([3_500, 3_500, 20_000])

    const w = await conflictingVenue('Arena Retry Again')
    const time2 = fakeTime()
    const stuck = scriptedModel(Array.from({ length: 10 }, () => rateLimited(20_000)))
    const r2 = await runLlmJudge(
      t.db,
      service,
      { model: stuck, snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [w.venueId], pacing: PACED, ...time2 },
    )
    expect(r2).toMatchObject({ status: 'stopped', stopReason: 'rate_limited', calls: 4 })
    expect(time2.sleeps).toEqual([3_500, 3_500, 20_000])

    // No hint at all: three answers in a row and the run stops without waiting longer.
    const time3 = fakeTime()
    const r3 = await runLlmJudge(
      t.db,
      service,
      { model: scriptedModel([rateLimited(), rateLimited(), rateLimited()]), snapshots: reader },
      { now: () => NOW, config: cfg, venueIds: [w.venueId], ...time3 },
    )
    expect(r3).toMatchObject({ status: 'stopped', stopReason: 'rate_limited', calls: 3 })
    expect(time3.sleeps).toEqual([])
  })

  test('the streak resets after an answer; the budget is charged only for what was used', async () => {
    const a = await conflictingVenue('Arena Streak A')
    const b = await conflictingVenue('Arena Streak B')
    const r = await runLlmJudge(
      t.db,
      service,
      {
        model: scriptedModel([
          rateLimited(),
          rateLimited(),
          'ok',
          rateLimited(),
          rateLimited(),
          'ok',
        ]),
        snapshots: reader,
      },
      {
        now: () => NOW,
        config: cfg,
        venueIds: [a.venueId, b.venueId],
        pacing: PACED,
        ...fakeTime(),
      },
    )
    expect(r).toMatchObject({ status: 'succeeded', calls: 6, rateLimited: 4, judged: 2 })
    expect(r.inputTokens).toBe(4_000)
  })

  test('a lost lease during a wait stops the run', async () => {
    const v = await conflictingVenue('Arena Lease Wait')
    const ac = new AbortController()
    const r = await runLlmJudge(
      t.db,
      service,
      { model: scriptedModel([rateLimited(), rateLimited()]), snapshots: reader },
      {
        now: () => NOW,
        config: cfg,
        venueIds: [v.venueId],
        pacing: PACED,
        signal: ac.signal,
        elapsed: () => 0,
        sleep: async () => ac.abort(),
      },
    )
    expect(r).toMatchObject({ status: 'stopped', stopReason: 'lease_lost', calls: 1 })
  })
})

describe('LLM judge selection', () => {
  /** A single-source OSM venue, named or not, with or without a stored snapshot. */
  async function osmOnly(opts: { name?: string; snapshot: boolean }) {
    place++
    const ref = `way/${70_000 + place}`
    const key = opts.snapshot ? `snap-single-${place}` : null
    if (key) await snapshot(key, 'osm', ref, `name=${opts.name ?? ''}\nleisure=pitch`)
    const meta = {
      source: 'osm' as const,
      sourceRef: ref,
      observedAt: daysAgo(10).toISOString(),
      fetchedAt: daysAgo(10).toISOString(),
      evidenceKey: key,
      extractor: 'test',
      extractorConfidence: 0.8,
    }
    const r = await ingestCandidate(
      t.db,
      service,
      {
        source: 'osm',
        sourceRef: ref,
        fetchedAt: meta.fetchedAt,
        observations: [
          ...(opts.name ? [{ ...meta, field: 'name' as const, value: opts.name }] : []),
          {
            ...meta,
            field: 'location',
            value: { lat: 20 + place * 0.05, lng: 105.8, accuracyM: 20 },
          },
          { ...meta, field: 'status', value: 'open' },
        ],
        ...(opts.name ? {} : { nameLabel: { key: 'nearStreet', params: { place: 'Road' } } }),
      },
      { now: daysAgo(10) },
    )
    return r.venueId!
  }

  test('evidence first: named venues with snapshots, then unnamed ones, then no snapshot', async () => {
    const noSnapshot = await osmOnly({ name: 'Arena Bare', snapshot: false })
    const unnamed = await osmOnly({ snapshot: true })
    const named = await osmOnly({ name: 'Arena Named', snapshot: true })
    const conflict = await conflictingVenue('Arena Order Conflict')
    const order = (
      await withVenueWriter(t.db, service, (tx) =>
        selectVenuesToJudge(tx, { ...cfg, maxVenuesPerRun: 10_000 }),
      )
    ).map((w) => w.venueId)
    const at = (id: string) => {
      expect(order).toContain(id)
      return order.indexOf(id)
    }
    expect(at(conflict.venueId)).toBeLessThan(at(named))
    expect(at(named)).toBeLessThan(at(unnamed))
    expect(at(unnamed)).toBeLessThan(at(noSnapshot))
  })

  test('top: the most source families and snapshots first, named first, snapshots required', async () => {
    const bare = await osmOnly({ name: 'Arena Top Bare', snapshot: false })
    const unnamed = await osmOnly({ snapshot: true })
    const named = await osmOnly({ name: 'Arena Top Named', snapshot: true })
    const twoSources = await conflictingVenue('Arena Top Two')
    const order = (
      await withVenueWriter(t.db, service, (tx) =>
        selectVenuesToJudge(tx, { ...cfg, maxVenuesPerRun: 10_000 }, { selection: 'top' }),
      )
    ).map((w) => w.venueId)
    expect(order[0]).toBeDefined()
    expect(order.indexOf(twoSources.venueId)).toBeGreaterThanOrEqual(0)
    expect(order.indexOf(twoSources.venueId)).toBeLessThan(order.indexOf(named))
    expect(order.indexOf(named)).toBeLessThan(order.indexOf(unnamed))
    expect(order).not.toContain(bare)
    const two = await withVenueWriter(t.db, service, (tx) =>
      selectVenuesToJudge(tx, { ...cfg, maxVenuesPerRun: 2 }, { selection: 'top' }),
    )
    expect(two).toHaveLength(2)
  })

  test('an area keeps only venues placed in it (coverage or SEO placement)', async () => {
    const hanoi = await osmOnly({ name: 'Arena Ha Noi', snapshot: true })
    const hcmc = await osmOnly({ name: 'Arena Saigon', snapshot: true })
    const elsewhere = await osmOnly({ name: 'Arena Elsewhere', snapshot: true })
    await t.db
      .update(venuePages)
      .set({ provinceId: 'ha-noi', provinceBasis: 'location' })
      .where(sql`${venuePages.venueId} = ${hanoi}`)
    await t.db.insert(venueCoverage).values({
      venueId: hcmc,
      provinceId: 'ho-chi-minh-city',
      provinceBasis: 'address',
      hasPrice: false,
      hasPhone: false,
      hasZalo: false,
      locationPrecision: 'precise',
      hasHours: false,
      photoCount: 0,
      venueStatus: 'open',
      sourceCount: 1,
      rowHash: 'x'.repeat(64),
      refreshedAt: NOW,
    })
    const pick = async (...areaIds: string[]) =>
      (
        await withVenueWriter(t.db, service, (tx) =>
          selectVenuesToJudge(tx, { ...cfg, maxVenuesPerRun: 10_000 }, { areaIds }),
        )
      ).map((w) => w.venueId)
    expect(await pick('ha-noi')).toEqual([hanoi])
    expect(await pick('ho-chi-minh-city')).toEqual([hcmc])
    expect(await pick('can-tho')).toEqual([])
    expect(await pick('ha-noi')).not.toContain(elsewhere)
    expect(new Set(await pick('ha-noi', 'ho-chi-minh-city'))).toEqual(new Set([hanoi, hcmc]))

    // The run takes the same filter.
    const model = scriptedModel([])
    const r = await runLlmJudge(
      t.db,
      service,
      { model, snapshots: reader },
      { now: () => NOW, config: cfg, areaIds: ['ha-noi'] },
    )
    expect(r.venuesConsidered).toBe(1)
    expect(model.prompts.every((p) => p.user.includes('Arena Ha Noi'))).toBe(true)
  })
})

describe('LLM judge on the golden set', () => {
  test('finds golden venues by their sources, scores answers, records nothing, caches', async () => {
    const v = await conflictingVenue('Arena Gold')
    const [osmObs] = await t.db
      .select({ sourceRef: observations.sourceRef })
      .from(observations)
      .where(sql`${observations.venueId} = ${v.venueId} and ${observations.source} = 'osm'`)
      .limit(1)
    const dirRef = (
      await t.db
        .select({ sourceRef: observations.sourceRef })
        .from(observations)
        .where(
          sql`${observations.venueId} = ${v.venueId} and ${observations.source} = 'directory_site'`,
        )
        .limit(1)
    )[0]!.sourceRef
    const obs = (
      source: 'osm' | 'directory_site',
      sourceRef: string,
      field: string,
      value: unknown,
    ) => ({
      id: `g-${source}-${field}`,
      field: field as 'name',
      factKey: '',
      value,
      source,
      sourceRef,
      observedAt: daysAgo(5).toISOString(),
      evidenceHash: null,
      assessment: null,
    })
    const golden = [
      {
        key: 'g-arena',
        stratum: 'test',
        isVenue: true,
        observations: [
          obs('osm', osmObs!.sourceRef, 'name', 'Arena Gold'),
          // Placeholders stand for the real numbers, by source.
          obs('osm', osmObs!.sourceRef, 'phone', '0900000001'),
          obs('directory_site', dirRef, 'phone', '0900000002'),
        ],
        labels: [
          { field: 'phone' as const, factKey: '', value: '0900000002', label: 'wrong' as const },
          { field: 'phone' as const, factKey: '', value: '0900000001', label: 'correct' as const },
        ],
      },
      {
        key: 'g-missing',
        stratum: 'test',
        isVenue: true,
        observations: [obs('osm', 'way/999999999', 'name', 'Nowhere')],
        labels: [],
      },
    ]
    const model = scriptedModel([], supportsDirectoryPhone)
    const report = await evaluateJudgeOnGolden(
      t.db,
      service,
      { model, snapshots: reader },
      { golden, limit: 5, config: cfg, now: () => NOW, pacing: PACED, ...fakeTime() },
    )
    expect(report).toMatchObject({
      goldenVenues: 2,
      found: 1,
      liveVenues: 1,
      notFound: ['g-missing'],
      evaluated: 1,
      run: { status: 'succeeded', calls: 1, judged: 1 },
    })
    // The judge supported the directory's number, labelled wrong; the status answer had no
    // exact quote (rejected).
    expect(report.byField.phone).toMatchObject({ supportedWrong: 1, supportedCorrect: 0 })
    expect(report.byField.status).toMatchObject({ rejected: 1 })
    expect(report.byField.total).toMatchObject({ supportedWrong: 1, rejected: 1, precision: 0 })
    // Nothing recorded for the venue.
    const rows = await t.db
      .select()
      .from(llmJudgeVerdicts)
      .where(sql`${llmJudgeVerdicts.venueId} = ${v.venueId}`)
    expect(rows).toEqual([])
    const llmObs = await t.db
      .select()
      .from(observations)
      .where(
        sql`${observations.venueId} = ${v.venueId} and ${observations.source} = 'llm_assessment'`,
      )
    expect(llmObs).toEqual([])
    const run = await t.db
      .select()
      .from(llmJudgeRuns)
      .where(sql`${llmJudgeRuns.id} = ${report.run.runId}`)
    expect(run[0]).toMatchObject({ trigger: 'golden', status: 'succeeded' })

    // A second evaluation replays the cached answer: no call, the same scores.
    const again = await evaluateJudgeOnGolden(
      t.db,
      service,
      { model, snapshots: reader },
      { golden, limit: 5, config: cfg, now: () => NOW, ...fakeTime() },
    )
    expect(again.run).toMatchObject({ calls: 0, cacheHits: 1, judged: 1 })
    expect(again.byField.total).toEqual(report.byField.total)
    expect(model.prompts).toHaveLength(1)
  })

  test('the daily rate limit stops an evaluation like a run', async () => {
    const v = await conflictingVenue('Arena Gold Capped')
    const [o] = await t.db
      .select({ sourceRef: observations.sourceRef })
      .from(observations)
      .where(sql`${observations.venueId} = ${v.venueId} and ${observations.source} = 'osm'`)
      .limit(1)
    const golden = [
      {
        key: 'g-capped',
        stratum: 'test',
        isVenue: true,
        observations: [
          {
            id: 'x',
            field: 'name' as const,
            factKey: '',
            value: 'Arena Gold Capped',
            source: 'osm' as const,
            sourceRef: o!.sourceRef,
            observedAt: daysAgo(5).toISOString(),
            evidenceHash: null,
            assessment: null,
          },
        ],
        labels: [],
      },
    ]
    const report = await evaluateJudgeOnGolden(
      t.db,
      service,
      {
        model: scriptedModel([rateLimited(), rateLimited(), rateLimited()]),
        snapshots: reader,
      },
      { golden, limit: 5, config: cfg, now: () => NOW, pacing: PACED, ...fakeTime() },
    )
    expect(report.run).toMatchObject({ status: 'stopped', stopReason: 'rate_limited', judged: 0 })
    expect(report.byField).toEqual({})
  })
})

describe('source accuracy and priors', () => {
  test('weekly accuracy rows, bounded proposals, operator approval applies the prior', async () => {
    // Twenty venues where OSM and a directory agree on the phone and a third site disagrees.
    for (let i = 0; i < 20; i++) {
      place++
      const at = { lat: 12 + place * 0.05, lng: 107, accuracyM: 20 }
      const m = (source: 'osm' | 'directory_site' | 'web_page', ref: string) => ({
        source,
        sourceRef: ref,
        observedAt: daysAgo(10).toISOString(),
        fetchedAt: daysAgo(10).toISOString(),
        evidenceKey: null,
        extractor: 'test',
        extractorConfidence: 0.8,
      })
      const osmRef = `way/${9000 + place}`
      const r = await ingestCandidate(
        t.db,
        service,
        {
          source: 'osm',
          sourceRef: osmRef,
          fetchedAt: daysAgo(10).toISOString(),
          observations: [
            { ...m('osm', osmRef), field: 'name', value: `Accuracy ${place}` },
            { ...m('osm', osmRef), field: 'location', value: at },
            { ...m('osm', osmRef), field: 'phone', value: PHONE_OSM },
          ],
        },
        { now: daysAgo(10) },
      )
      await recordVenueObservations(
        t.db,
        service,
        r.venueId!,
        [
          {
            ...m('directory_site', `https://agree.example.vn/${place}`),
            field: 'phone',
            value: PHONE_OSM,
          },
          {
            ...m('web_page', `https://wrong.example.vn/${place}`),
            field: 'phone',
            value: PHONE_DIR,
          },
        ],
        { now: daysAgo(10) },
      )
    }
    const acc = { ...DEFAULT_SOURCE_ACCURACY_CONFIG, minSamples: 10 }
    const r = await refreshSourceAccuracy(t.db, service, { now: NOW, config: acc, batchSize: 7 })
    expect(r.venues).toBeGreaterThanOrEqual(20)
    expect(r.periodStart).toBe('2026-12-07')
    const points = await listSourceAccuracy(t.db, {
      level: 'kind',
      subject: 'web_page',
      field: 'phone',
    })
    expect(points[0]).toMatchObject({ periodStart: '2026-12-07', disagree: expect.any(Number) })
    expect(points[0]!.precision).toBeLessThan(0.2)
    const fam = await listSourceAccuracy(t.db, {
      level: 'family',
      subject: 'web_page:wrong.example.vn',
    })
    expect(fam).toHaveLength(1)

    // Idempotent per week: a second refresh replaces the rows and proposes nothing new.
    const again = await refreshSourceAccuracy(t.db, service, { now: NOW, config: acc })
    expect(again.rows).toBe(r.rows)

    const pending = await listPriorProposals(t.db, { status: 'pending' })
    const down = pending.items.find((p) => p.sourceKind === 'web_page' && p.field === 'phone')!
    expect(down.proposedPrior).toBeLessThan(down.currentPrior)
    expect(down.currentPrior - down.proposedPrior).toBeLessThanOrEqual(acc.maxStep + 1e-9)
    expect(pending.items.every((p) => !acc.fixedPriorSources.includes(p.sourceKind))).toBe(true)

    // Nothing applies until an operator approves.
    const approved = await decidePriorProposal(
      t.db,
      operator,
      { proposalId: down.id, decision: 'approved', note: 'checked' },
      { now: NOW },
    )
    expect(approved).toMatchObject({
      status: 'approved',
      decidedBy: 'operator:op-1',
      note: 'checked',
    })
    await expect(
      decidePriorProposal(t.db, operator, { proposalId: down.id, decision: 'rejected' }),
    ).rejects.toMatchObject({ problemCode: 'proposal_not_pending', code: 'conflict' })
    await expect(
      decidePriorProposal(t.db, operator, {
        proposalId: '01890000-0000-7000-8000-000000000002',
        decision: 'approved',
      }),
    ).rejects.toMatchObject({ problemCode: 'proposal_not_found', code: 'not_found' })

    // The approved prior is in force: a proposal made from the old prior is outdated.
    await withVenueWriter(t.db, service, (tx) =>
      recordPriorProposals(
        tx,
        [
          {
            sourceKind: 'web_page',
            field: 'phone',
            currentPrior: down.currentPrior,
            proposedPrior: 0.2,
            precision: 0.1,
            samples: 99,
          },
        ],
        { periodStart: '2026-12-14', methodVersion: acc.methodVersion, now: NOW },
      ),
    )
    const stale = (await listPriorProposals(t.db, { status: 'pending' })).items.find(
      (p) => p.periodStart === '2026-12-14',
    )!
    await expect(
      decidePriorProposal(t.db, operator, { proposalId: stale.id, decision: 'approved' }),
    ).rejects.toMatchObject({ problemCode: 'proposal_outdated' })
    const rejected = await decidePriorProposal(t.db, operator, {
      proposalId: stale.id,
      decision: 'rejected',
    })
    expect(rejected.status).toBe('rejected')

    // The older week's proposals for the same key are superseded by the newer one.
    const superseded = await listPriorProposals(t.db, { status: 'superseded' })
    expect(superseded.items.every((p) => p.periodStart < '2026-12-14')).toBe(true)

    // Rebuilding the applied priors from the decision log gives the same table.
    await rebuildAppliedPriors(t.db, service)
    const truth = await withVenueWriter(t.db, service, async (tx) => {
      const { loadVenueTruthConfig } = await import('../src/crawl-verification/repository/priors')
      return loadVenueTruthConfig(tx)
    })
    expect(priorOf(truth, 'web_page', 'phone')).toBe(down.proposedPrior)
    expect(priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'web_page', 'phone')).toBe(down.currentPrior)
  })

  test('concurrent decisions on one proposal: exactly one wins', async () => {
    await withVenueWriter(t.db, service, (tx) =>
      recordPriorProposals(
        tx,
        [
          {
            sourceKind: 'directory_site',
            field: 'name',
            currentPrior: priorOf(DEFAULT_VENUE_TRUTH_CONFIG, 'directory_site', 'name'),
            proposedPrior: 0.5,
            precision: 0.4,
            samples: 50,
          },
        ],
        { periodStart: '2026-12-21', methodVersion: 'loo-v1', now: NOW },
      ),
    )
    const p = (await listPriorProposals(t.db, { status: 'pending' })).items.find(
      (x) => x.periodStart === '2026-12-21',
    )!
    const outcomes = await Promise.allSettled([
      decidePriorProposal(t.db, operator, { proposalId: p.id, decision: 'approved' }),
      decidePriorProposal(
        t.db,
        { kind: 'operator', id: 'op-2' },
        { proposalId: p.id, decision: 'rejected' },
      ),
    ])
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter((o) => o.status === 'rejected')).toHaveLength(1)
  })
})

describe('grants and RLS', () => {
  const asRole = async (role: string, q: string) =>
    t.db.transaction(async (tx) => {
      await tx.execute(sql.raw(`set local role ${role}`))
      return tx.execute(sql.raw(q))
    })

  test.each([
    'venue_field_verdicts',
    'llm_judge_runs',
    'llm_judge_cache',
    'llm_judge_verdicts',
    'llm_judge_budget_days',
    'source_accuracy',
    'source_prior_proposals',
    'source_prior_decisions',
    'source_priors_applied',
  ])('the app role cannot read %s', async (table) => {
    await expect(asRole('scm_app', `select 1 from ${table} limit 1`)).rejects.toThrow()
  })

  test('the ops reader reads the logs but not the cache, and writes nothing', async () => {
    const runs = await withOpsRole(t.db, 'scm_ops_reader', (tx) =>
      tx.execute(sql`select count(*) from llm_judge_runs`),
    )
    expect(runs).toBeDefined()
    await expect(
      asRole('scm_ops_reader', 'select 1 from llm_judge_cache limit 1'),
    ).rejects.toThrow()
    await expect(asRole('scm_ops_reader', `delete from venue_field_verdicts`)).rejects.toThrow()
  })

  test('the venue writer reads snapshot metadata only, and cannot rewrite the judge log', async () => {
    await expect(
      asRole('scm_venue_writer', 'select key, sha256 from crawl_snapshots limit 1'),
    ).resolves.toBeDefined()
    await expect(
      asRole('scm_venue_writer', 'select byte_size from crawl_snapshots limit 1'),
    ).rejects.toThrow()
    await expect(
      asRole('scm_venue_writer', 'update llm_judge_verdicts set accepted = false'),
    ).rejects.toThrow()
    await expect(asRole('scm_venue_writer', 'delete from llm_judge_verdicts')).rejects.toThrow()
    await expect(asRole('scm_venue_writer', 'delete from source_prior_decisions')).rejects.toThrow()
  })

  test('only the judge writes llm_assessment observations, with an assessment', async () => {
    await expect(
      ingestCandidate(t.db, service, {
        source: 'llm_assessment',
        sourceRef: 'x',
        fetchedAt: NOW.toISOString(),
        observations: [],
      }),
    ).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(
      t.db.execute(sql`update observations set assessment = 'supported' where source = 'osm'`),
    ).rejects.toThrow()
  })
})
