import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm'
import {
  SocialHaltReason,
  SocialPlatform,
  type SocialActor,
  type SocialSourceEventKind,
  type SocialSourceStatus,
  type SocialSourceView,
  type SocialStateReason,
} from '@scm/contract'
import type { Database, Tx } from '../db/client'
import { crawlSnapshots } from '../db/crawler-schema'
import { markUnreferencedBlobs } from '../crawl-retention/repository'
import {
  socialAccountUsage,
  socialSourceEvents,
  socialSources,
  socialTargetVisits,
} from '../db/social-schema'

/*
 * Social sources (ADR 0033): platform state (active / halted / paused) with its append-only
 * event log, the daily navigation budget, target visits and snapshot retention. Global
 * crawler data without personal data. The worker acts as scm_crawler; the API's owner
 * controls act as scm_social_operator (drizzle 0028). Errors are stable codes.
 */

export { SOCIAL_TABLES } from '../db/social-schema'

/** Crawl source kinds whose snapshots are social pages (retention, ADR 0033). */
export const SOCIAL_SNAPSHOT_SOURCES = ['facebook_page', 'tiktok'] as const

export type SocialRole = 'scm_crawler' | 'scm_social_operator'

export class SocialError extends Error {
  constructor(readonly code: 'social_invalid_input') {
    super(code)
    this.name = 'SocialError'
  }
}

/** One transaction as `role`. */
export function withSocialRole<T>(
  db: Database,
  role: SocialRole,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${role}`))
    return fn(tx)
  })
}

const VN_OFFSET_MS = 7 * 3_600_000

/** The calendar day in Asia/Ho_Chi_Minh (UTC+7, no daylight saving), YYYY-MM-DD. */
export function socialLocalDay(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10)
}

const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/
const TARGET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const CODE = /^[a-z][a-z0-9_]{0,63}$/

function assert(ok: boolean): asserts ok {
  if (!ok) throw new SocialError('social_invalid_input')
}

const platformOf = (p: string) => {
  const r = SocialPlatform.safeParse(p)
  assert(r.success)
  return r.data!
}

export type SocialSourceState = {
  platform: SocialPlatform
  status: SocialSourceStatus
  reason: SocialStateReason | null
  since: Date
}

type SourceRow = typeof socialSources.$inferSelect

const toState = (r: SourceRow): SocialSourceState => ({
  platform: r.platform as SocialPlatform,
  status: r.status as SocialSourceStatus,
  reason: r.reason as SocialStateReason | null,
  since: r.since,
})

/** The row, created as active when missing (the migration seeds both platforms). */
async function lockSource(tx: Tx, platform: SocialPlatform, now: Date): Promise<SourceRow> {
  await tx
    .insert(socialSources)
    .values({ platform, status: 'active', since: now, updatedAt: now })
    .onConflictDoNothing()
  const [row] = await tx
    .select()
    .from(socialSources)
    .where(eq(socialSources.platform, platform))
    .for('update')
  return row!
}

async function transition(
  tx: Tx,
  row: SourceRow,
  next: { status: SocialSourceStatus; reason: SocialStateReason | null },
  event: {
    kind: SocialSourceEventKind
    actor: SocialActor
    runId?: string | null
    now: Date
  },
): Promise<SourceRow> {
  const [updated] = await tx
    .update(socialSources)
    .set({ status: next.status, reason: next.reason, since: event.now, updatedAt: event.now })
    .where(eq(socialSources.platform, row.platform))
    .returning()
  await tx.insert(socialSourceEvents).values({
    platform: row.platform,
    kind: event.kind,
    reason: event.kind === 'resumed' ? null : next.reason,
    actor: event.actor,
    runId: event.runId ?? null,
    occurredAt: event.now,
  })
  return updated!
}

// ---- worker (scm_crawler) ---------------------------------------------------------------

export async function getSocialSourceState(
  db: Database,
  platform: SocialPlatform,
): Promise<SocialSourceState> {
  const p = platformOf(platform)
  const [row] = await withSocialRole(db, 'scm_crawler', (tx) =>
    tx.select().from(socialSources).where(eq(socialSources.platform, p)),
  )
  return row ? toState(row) : { platform: p, status: 'active', reason: null, since: new Date(0) }
}

/**
 * Halts an active platform after a stop signal (checkpoint, CAPTCHA, login wall, rate limit).
 * Idempotent: a platform that is already halted or paused is left as it is (`changed: false`).
 */
export async function haltSocialSource(
  db: Database,
  input: { platform: SocialPlatform; reason: SocialHaltReason; runId?: string | null; now: Date },
): Promise<{ changed: boolean; state: SocialSourceState }> {
  const p = platformOf(input.platform)
  assert(SocialHaltReason.safeParse(input.reason).success)
  return withSocialRole(db, 'scm_crawler', async (tx) => {
    const row = await lockSource(tx, p, input.now)
    if (row.status !== 'active') return { changed: false, state: toState(row) }
    const next = await transition(
      tx,
      row,
      { status: 'halted', reason: input.reason },
      { kind: 'halted', actor: 'system', runId: input.runId, now: input.now },
    )
    return { changed: true, state: toState(next) }
  })
}

/**
 * Takes one navigation from the platform's daily budget, atomically: false when `limit`
 * navigations were already taken on that local day.
 */
export async function takeSocialNavigation(
  db: Database,
  input: { platform: SocialPlatform; localDay: string; limit: number; now: Date },
): Promise<{ taken: boolean; navigations: number }> {
  const p = platformOf(input.platform)
  assert(LOCAL_DAY.test(input.localDay) && Number.isInteger(input.limit) && input.limit >= 0)
  return withSocialRole(db, 'scm_crawler', async (tx) => {
    if (input.limit === 0) return { taken: false, navigations: await usageOf(tx, p, input) }
    const rows = await tx
      .insert(socialAccountUsage)
      .values({ platform: p, localDay: input.localDay, navigations: 1, updatedAt: input.now })
      .onConflictDoUpdate({
        target: [socialAccountUsage.platform, socialAccountUsage.localDay],
        set: { navigations: sql`${socialAccountUsage.navigations} + 1`, updatedAt: input.now },
        setWhere: sql`${socialAccountUsage.navigations} < ${input.limit}`,
      })
      .returning({ navigations: socialAccountUsage.navigations })
    if (rows.length === 1) return { taken: true, navigations: rows[0]!.navigations }
    return { taken: false, navigations: await usageOf(tx, p, input) }
  })
}

async function usageOf(tx: Tx, platform: SocialPlatform, input: { localDay: string }) {
  const [row] = await tx
    .select({ n: socialAccountUsage.navigations })
    .from(socialAccountUsage)
    .where(
      and(
        eq(socialAccountUsage.platform, platform),
        eq(socialAccountUsage.localDay, input.localDay),
      ),
    )
  return row?.n ?? 0
}

/** Counts scrolls on the day's usage row (for the run log; scrolls are capped per page). */
export async function addSocialScrolls(
  db: Database,
  input: { platform: SocialPlatform; localDay: string; scrolls: number; now: Date },
): Promise<void> {
  const p = platformOf(input.platform)
  assert(LOCAL_DAY.test(input.localDay) && Number.isInteger(input.scrolls) && input.scrolls >= 0)
  if (input.scrolls === 0) return
  await withSocialRole(db, 'scm_crawler', (tx) =>
    tx
      .insert(socialAccountUsage)
      .values({
        platform: p,
        localDay: input.localDay,
        scrolls: input.scrolls,
        updatedAt: input.now,
      })
      .onConflictDoUpdate({
        target: [socialAccountUsage.platform, socialAccountUsage.localDay],
        set: {
          scrolls: sql`${socialAccountUsage.scrolls} + ${input.scrolls}`,
          updatedAt: input.now,
        },
      }),
  )
}

export type SocialTargetVisit = {
  targetId: string
  platform: SocialPlatform
  lastVisitedAt: Date
  lastOutcome: string
  consecutiveFailures: number
  nextDueAt: Date
  lastRunId: string | null
}

export async function listSocialTargetVisits(
  db: Database,
  platform: SocialPlatform,
): Promise<SocialTargetVisit[]> {
  const p = platformOf(platform)
  const rows = await withSocialRole(db, 'scm_crawler', (tx) =>
    tx
      .select()
      .from(socialTargetVisits)
      .where(eq(socialTargetVisits.platform, p))
      .orderBy(asc(socialTargetVisits.nextDueAt)),
  )
  return rows.map((r) => ({ ...r, platform: r.platform as SocialPlatform }))
}

/** Upserts a target's visit; `failed` counts consecutive failures, a success resets them. */
export async function recordSocialTargetVisit(
  db: Database,
  input: {
    targetId: string
    platform: SocialPlatform
    at: Date
    outcome: string
    failed: boolean
    nextDueAt: Date
    runId: string | null
  },
): Promise<SocialTargetVisit> {
  const p = platformOf(input.platform)
  assert(TARGET_ID.test(input.targetId) && CODE.test(input.outcome))
  assert(input.nextDueAt.getTime() >= input.at.getTime())
  const [row] = await withSocialRole(db, 'scm_crawler', (tx) =>
    tx
      .insert(socialTargetVisits)
      .values({
        targetId: input.targetId,
        platform: p,
        lastVisitedAt: input.at,
        lastOutcome: input.outcome,
        consecutiveFailures: input.failed ? 1 : 0,
        nextDueAt: input.nextDueAt,
        lastRunId: input.runId,
      })
      .onConflictDoUpdate({
        target: socialTargetVisits.targetId,
        set: {
          platform: p,
          lastVisitedAt: input.at,
          lastOutcome: input.outcome,
          consecutiveFailures: input.failed
            ? sql`${socialTargetVisits.consecutiveFailures} + 1`
            : 0,
          nextDueAt: input.nextDueAt,
          lastRunId: input.runId,
        },
      })
      .returning(),
  )
  return { ...row!, platform: row!.platform as SocialPlatform }
}

/** Social snapshot keys first fetched before `before`, oldest first (retention). */
export async function listExpiredSocialSnapshots(
  db: Database,
  input: { before: Date; limit: number },
): Promise<string[]> {
  assert(Number.isInteger(input.limit) && input.limit > 0 && input.limit <= 1000)
  const rows = await withSocialRole(db, 'scm_crawler', (tx) =>
    tx
      .select({ key: crawlSnapshots.key })
      .from(crawlSnapshots)
      .where(
        and(
          inArray(crawlSnapshots.source, [...SOCIAL_SNAPSHOT_SOURCES]),
          lt(crawlSnapshots.fetchedAt, input.before),
        ),
      )
      .orderBy(asc(crawlSnapshots.fetchedAt))
      .limit(input.limit),
  )
  return rows.map((r) => r.key)
}

/**
 * Deletes snapshot rows by key; only social sources' rows, whatever keys are passed. Blobs no
 * row references any more are marked in the same transaction; the crawl_retention job deletes
 * their bytes after the grace period (ADR 0034: content is shared by sha256, so bytes are never
 * deleted by snapshot key).
 */
export async function deleteSocialSnapshots(db: Database, keys: string[]): Promise<number> {
  if (keys.length === 0) return 0
  return withSocialRole(db, 'scm_crawler', async (tx) => {
    const rows = await tx
      .delete(crawlSnapshots)
      .where(
        and(
          inArray(crawlSnapshots.key, keys),
          inArray(crawlSnapshots.source, [...SOCIAL_SNAPSHOT_SOURCES]),
        ),
      )
      .returning({ key: crawlSnapshots.key, sha256: crawlSnapshots.sha256 })
    await markUnreferencedBlobs(
      tx,
      rows.map((r) => r.sha256),
    )
    return rows.length
  })
}

/** Deletes usage rows of days before `beforeDay` (they only feed today's budget). */
export async function pruneSocialUsage(db: Database, beforeDay: string): Promise<number> {
  assert(LOCAL_DAY.test(beforeDay))
  const rows = await withSocialRole(db, 'scm_crawler', (tx) =>
    tx
      .delete(socialAccountUsage)
      .where(lt(socialAccountUsage.localDay, beforeDay))
      .returning({ platform: socialAccountUsage.platform }),
  )
  return rows.length
}

// ---- owner controls (scm_social_operator) ------------------------------------------------

async function view(tx: Tx, row: SourceRow, localDay: string): Promise<SocialSourceView> {
  const platform = row.platform as SocialPlatform
  const [last] = await tx
    .select()
    .from(socialSourceEvents)
    .where(eq(socialSourceEvents.platform, platform))
    .orderBy(desc(socialSourceEvents.occurredAt), desc(socialSourceEvents.id))
    .limit(1)
  return {
    platform,
    status: row.status as SocialSourceStatus,
    reason: row.reason as SocialStateReason | null,
    since: row.since.toISOString(),
    navigationsToday: await usageOf(tx, platform, { localDay }),
    lastEvent: last
      ? {
          kind: last.kind as SocialSourceEventKind,
          reason: last.reason as SocialStateReason | null,
          actor: last.actor as SocialActor,
          at: last.occurredAt.toISOString(),
        }
      : null,
  }
}

/** Every platform with its state, last event and today's navigations. */
export async function listSocialSources(
  db: Database,
  input: { now: Date },
): Promise<SocialSourceView[]> {
  const localDay = socialLocalDay(input.now)
  return withSocialRole(db, 'scm_social_operator', async (tx) => {
    const rows = await tx.select().from(socialSources).orderBy(asc(socialSources.platform))
    const byPlatform = new Map(rows.map((r) => [r.platform, r]))
    const out: SocialSourceView[] = []
    for (const platform of SocialPlatform.options) {
      const row = byPlatform.get(platform) ?? {
        platform,
        status: 'active',
        reason: null,
        since: new Date(0),
        updatedAt: new Date(0),
      }
      out.push(await view(tx, row, localDay))
    }
    return out
  })
}

/** The owner's kill switch for one platform. Idempotent. */
export async function pauseSocialSource(
  db: Database,
  input: { platform: SocialPlatform; now: Date },
): Promise<SocialSourceView> {
  const p = platformOf(input.platform)
  return withSocialRole(db, 'scm_social_operator', async (tx) => {
    let row = await lockSource(tx, p, input.now)
    if (row.status !== 'paused') {
      row = await transition(
        tx,
        row,
        { status: 'paused', reason: 'owner_paused' },
        { kind: 'paused', actor: 'operator', now: input.now },
      )
    }
    return view(tx, row, socialLocalDay(input.now))
  })
}

/** Clears a halt or a pause. Idempotent: an active platform records nothing. */
export async function resumeSocialSource(
  db: Database,
  input: { platform: SocialPlatform; now: Date },
): Promise<SocialSourceView> {
  const p = platformOf(input.platform)
  return withSocialRole(db, 'scm_social_operator', async (tx) => {
    let row = await lockSource(tx, p, input.now)
    if (row.status !== 'active') {
      row = await transition(
        tx,
        row,
        { status: 'active', reason: null },
        { kind: 'resumed', actor: 'operator', now: input.now },
      )
    }
    return view(tx, row, socialLocalDay(input.now))
  })
}
