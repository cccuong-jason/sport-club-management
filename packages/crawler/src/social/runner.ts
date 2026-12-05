import { SocialPlatform } from '@scm/contract'
import { candidateKey } from '../candidates'
import { CrawlError } from '../errors'
import type { BrowserFetcher } from '../browser/fetcher'
import { failureBackoffMs, inActiveHours, type PacingConfig } from '../browser/pacing'
import { outcomeCode, storeRawDocument } from '../pipeline'
import type { IngestSink } from '../sink'
import type { SourceAdapter } from '../sources/types'
import type { BlobStore, CrawlStore } from '../store'
import { socialSourceOf, viewRef } from './adapter'
import type { SocialStateStore, TargetVisit } from './state'
import { isSocialStop } from './stop'
import { revisitMs, targetViews, type SocialTarget } from './targets'

/*
 * The social tick (ADR 0033), run by the scheduler on the one worker that has the browser.
 * For each platform with a browser: refuse when the kill switch is on or the platform is
 * halted or paused, or outside its hours; otherwise visit the targets that are due, oldest
 * first, up to the tick's page loads. A visit is one crawl run (run log and counters as for
 * any source): load each view, store the sanitised snapshot (raw HTML related), map it and send
 * the candidates to the ingest sink (idempotent per candidate). A stop page halts the platform
 * for good (until the owner resumes); a failed visit only backs that target off.
 */

export type SocialRunnerDeps = {
  store: CrawlStore
  blobs: BlobStore
  state: SocialStateStore
  sink: IngestSink
  /** Browser fetchers of the platforms this worker crawls. */
  fetchers: Partial<Record<SocialPlatform, BrowserFetcher>>
  adapters: Record<SocialPlatform, SourceAdapter>
  targets: readonly SocialTarget[]
  pacing: Record<SocialPlatform, PacingConfig>
  killSwitch: () => boolean
  dryRun?: boolean
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
}

export type SocialTickResult = {
  visits: number
  pages: number
  candidates: number
  emitted: number
  failedVisits: number
  /** Platforms halted (now or before), paused by the owner, outside hours, out of budget. */
  halted: number
  paused: number
  outsideHours: number
  budgetSpent: number
  killSwitch: number
  /** Platforms with no target due. */
  idle: number
}

/** Codes that stop the platform for this tick without blaming the target. */
const PLATFORM_CODES = new Set([
  'social_kill_switch',
  'social_paused',
  'social_source_halted',
  'social_outside_hours',
  'social_budget_daily',
  'browser_unavailable',
  'rate_limited',
])

const WEEK_MS = 7 * 86_400_000

/** Targets due at `now`: never visited first, then the longest unvisited; ties by id. */
export function dueTargets(
  targets: readonly SocialTarget[],
  visits: readonly TargetVisit[],
  now: Date,
): SocialTarget[] {
  const byId = new Map(visits.map((v) => [v.targetId, v]))
  return targets
    .filter((t) => t.enabled)
    .filter((t) => {
      const v = byId.get(t.id)
      return !v || v.nextDueAt.getTime() <= now.getTime()
    })
    .sort((a, b) => {
      const va = byId.get(a.id)?.lastVisitedAt.getTime() ?? -1
      const vb = byId.get(b.id)?.lastVisitedAt.getTime() ?? -1
      return va - vb || a.id.localeCompare(b.id)
    })
}

/** When a target is next due after a visit that ended with `outcome`. */
export function nextDueAt(
  target: SocialTarget,
  at: Date,
  outcome: { ok: boolean; code: string; failures: number },
): Date {
  const revisit = revisitMs(target)
  if (outcome.ok) return new Date(at.getTime() + revisit)
  if (outcome.code === 'social_group_not_readable') return new Date(at.getTime() + WEEK_MS)
  return new Date(at.getTime() + failureBackoffMs(outcome.failures, revisit))
}

type VisitOutcome =
  | { kind: 'done'; ok: boolean; code: string; pages: number; candidates: number; emitted: number }
  | { kind: 'halted'; pages: number }
  | { kind: 'platform'; code: string; pages: number }

const codeOf = (e: unknown) => (e instanceof CrawlError ? e.code : 'internal_error')

export function createSocialRunner(deps: SocialRunnerDeps) {
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? (() => {})
  const { store, state } = deps

  async function emit(runId: string, candidate: Parameters<IngestSink['ingest']>[0]) {
    const key = `emit:${candidateKey(candidate)}`
    if (await store.isJobDone(key)) return false
    const res = await deps.sink.ingest(candidate)
    const outcome = outcomeCode(res.outcome)
    await store.markJobDone({ key, queue: 'social-emit', runId, outcome })
    await store.bump(runId, { emitted: 1, outcomes: { [outcome]: 1 } })
    return true
  }

  async function visit(
    platform: SocialPlatform,
    fetcher: BrowserFetcher,
    target: SocialTarget,
    failures: number,
  ): Promise<VisitOutcome> {
    const adapter = deps.adapters[platform]
    const source = socialSourceOf(platform)
    const views = targetViews(target)
    const startedAt = now()
    const run = await store.createRun({
      areaId: target.areaId,
      source,
      trigger: 'schedule',
      dryRun: deps.dryRun ?? false,
      maxPages: views.length,
      maxLlmTokens: 0,
      deadlineAt: new Date(startedAt.getTime() + 60 * 60_000),
    })
    const http = fetcher.httpFor(run.id, () => store.reservePage(run.id))
    let pages = 0
    let candidates = 0
    let emitted = 0
    const failed: string[] = []

    for (const v of views) {
      let doc
      try {
        doc = await adapter.fetch(
          { source, ref: viewRef(target.id, v.view), url: v.url },
          { http, now },
        )
        pages++
      } catch (e) {
        const code = codeOf(e)
        if (isSocialStop(e)) {
          await store.bump(run.id, { errors: 1, reasons: { [code]: 1 } })
          await store.finishRun(run.id, 'stopped', code)
          log({ event: 'social_visit_halted', platform, target: target.id, code })
          return { kind: 'halted', pages: pages + 1 }
        }
        if (PLATFORM_CODES.has(code)) {
          await store.bump(run.id, { skipped: 1, reasons: { [code]: 1 } })
          await store.finishRun(run.id, 'stopped', code)
          return { kind: 'platform', code, pages }
        }
        await store.bump(run.id, { errors: 1, reasons: { [code]: 1 } })
        failed.push(code)
        if (!(e instanceof CrawlError)) {
          log({
            event: 'social_visit_error',
            platform,
            target: target.id,
            name: (e as Error)?.name,
          })
        }
        continue
      }
      await store.bump(run.id, { discovered: 1 })
      const meta = await storeRawDocument(deps, run.id, doc)
      const mapped = await adapter.map({ meta, bytes: doc.bytes, related: [] })
      const result = mapped ?? { candidates: [], followUps: [], skipped: ['not_mapped'] }
      const reasons: Record<string, number> = {}
      for (const r of result.skipped) reasons[r] = (reasons[r] ?? 0) + 1
      await store.bump(run.id, {
        extracted: 1,
        candidates: result.candidates.length,
        skipped: result.skipped.length,
        reasons,
      })
      candidates += result.candidates.length
      for (const c of result.candidates) {
        try {
          if (await emit(run.id, c)) emitted++
        } catch (e) {
          const code = codeOf(e)
          await store.bump(run.id, { errors: 1, reasons: { [code]: 1 } })
        }
      }
    }

    const ok = failed.length < views.length
    const code = ok ? 'visited' : (failed[0] ?? 'failed')
    await store.finishRun(run.id, ok ? 'succeeded' : 'failed', ok ? null : code)
    const at = now()
    await state.recordVisit({
      targetId: target.id,
      platform,
      at,
      outcome: code,
      failed: !ok,
      nextDueAt: nextDueAt(target, at, { ok, code, failures: failures + 1 }),
      runId: run.id,
    })
    log({ event: 'social_visit', platform, target: target.id, ok, code, candidates, emitted })
    return { kind: 'done', ok, code, pages, candidates, emitted }
  }

  /** One tick over every platform with a browser. `signal` stops between visits. */
  async function tick(opts: { signal?: AbortSignal } = {}): Promise<SocialTickResult> {
    const r: SocialTickResult = {
      visits: 0,
      pages: 0,
      candidates: 0,
      emitted: 0,
      failedVisits: 0,
      halted: 0,
      paused: 0,
      outsideHours: 0,
      budgetSpent: 0,
      killSwitch: 0,
      idle: 0,
    }
    if (deps.killSwitch()) {
      r.killSwitch = 1
      return r
    }
    for (const platform of SocialPlatform.options) {
      const fetcher = deps.fetchers[platform]
      if (!fetcher) continue
      const s = await state.state(platform)
      if (s.status === 'halted') {
        r.halted++
        continue
      }
      if (s.status === 'paused') {
        r.paused++
        continue
      }
      const pacing = deps.pacing[platform]
      if (!inActiveHours(now(), pacing.activeHours)) {
        r.outsideHours++
        continue
      }
      const visits = await state.visits(platform)
      const failures = new Map(visits.map((v) => [v.targetId, v.consecutiveFailures]))
      const due = dueTargets(
        deps.targets.filter((t) => t.platform === platform),
        visits,
        now(),
      )
      if (due.length === 0) {
        r.idle++
        continue
      }
      let loads = 0
      for (const target of due) {
        if (opts.signal?.aborted) break
        const views = targetViews(target).length
        if (loads > 0 && loads + views > pacing.navigationsPerTick) break
        if (loads >= pacing.navigationsPerTick) break
        const out = await visit(platform, fetcher, target, failures.get(target.id) ?? 0)
        loads += Math.max(out.pages, 1)
        r.pages += out.pages
        if (out.kind === 'halted') {
          r.halted++
          break
        }
        if (out.kind === 'platform') {
          if (out.code === 'social_budget_daily') r.budgetSpent++
          else if (out.code === 'social_kill_switch') r.killSwitch = 1
          else if (out.code === 'social_paused') r.paused++
          else if (out.code === 'social_source_halted') r.halted++
          else if (out.code === 'social_outside_hours') r.outsideHours++
          break
        }
        r.visits++
        r.candidates += out.candidates
        r.emitted += out.emitted
        if (!out.ok) r.failedVisits++
      }
    }
    return r
  }

  return { tick, dueTargets }
}

export type SocialRunner = ReturnType<typeof createSocialRunner>
