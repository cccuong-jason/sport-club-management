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
  venueEvidence,
  venueJudgeWork,
  verdictDistribution,
  type JudgeModel,
  type JudgePrompt,
  type SnapshotTextSource,
} from '../src/crawl-verification'
import { crawlSnapshots } from '../src/db/crawler-schema'
import { llmJudgeCache, llmJudgeVerdicts } from '../src/db/crawl-verification-schema'
import { observations, venues } from '../src/db/venue-schema'
import { withOpsRole } from '../src/ops/repository/tx'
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
    expect(judgeExtractorId('claude-haiku-5-5')).toBe('judge-haiku-5.5@judge-v1')
    expect(judgeExtractorId('gpt-x/mini')).toBe('judge-gpt-x_mini@judge-v1')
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
        code: 'llm_rate_limited',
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
      skipped: { 'error:llm_rate_limited': 1 },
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
