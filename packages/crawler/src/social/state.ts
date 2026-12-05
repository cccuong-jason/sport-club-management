import type {
  SocialHaltReason,
  SocialPlatform,
  SocialSourceStatus,
  SocialStateReason,
} from '@scm/contract'

/*
 * What the social browser and runner need from the database (ADR 0033), as an interface. The
 * worker implements it on @scm/core (role scm_crawler); tests and dry runs use memory.
 */

export type SourceState = { status: SocialSourceStatus; reason: SocialStateReason | null }

export type TargetVisit = {
  targetId: string
  lastVisitedAt: Date
  lastOutcome: string
  consecutiveFailures: number
  nextDueAt: Date
}

export interface SocialStateStore {
  state(platform: SocialPlatform): Promise<SourceState>
  /** Halts an active platform; false when it was already halted or paused. */
  halt(platform: SocialPlatform, reason: SocialHaltReason, runId: string | null): Promise<boolean>
  /** One page load from the day's budget; false when `limit` were already taken. */
  takeNavigation(platform: SocialPlatform, localDay: string, limit: number): Promise<boolean>
  addScrolls(platform: SocialPlatform, localDay: string, scrolls: number): Promise<void>
  visits(platform: SocialPlatform): Promise<TargetVisit[]>
  recordVisit(input: {
    targetId: string
    platform: SocialPlatform
    at: Date
    outcome: string
    failed: boolean
    nextDueAt: Date
    runId: string | null
  }): Promise<void>
}

export function memorySocialState() {
  const states = new Map<SocialPlatform, SourceState>()
  const usage = new Map<string, { navigations: number; scrolls: number }>()
  const visits = new Map<string, TargetVisit & { platform: SocialPlatform }>()
  const halts: { platform: SocialPlatform; reason: SocialHaltReason; runId: string | null }[] = []
  const day = (platform: SocialPlatform, d: string) => {
    const key = `${platform}:${d}`
    let u = usage.get(key)
    if (!u) usage.set(key, (u = { navigations: 0, scrolls: 0 }))
    return u
  }
  const store: SocialStateStore & {
    halts: typeof halts
    usage: (platform: SocialPlatform, localDay: string) => { navigations: number; scrolls: number }
    set: (platform: SocialPlatform, s: SourceState) => void
    visitMap: typeof visits
  } = {
    halts,
    visitMap: visits,
    usage: (platform, d) => ({ ...day(platform, d) }),
    set: (platform, s) => void states.set(platform, s),
    async state(platform) {
      return states.get(platform) ?? { status: 'active', reason: null }
    },
    async halt(platform, reason, runId) {
      const s = states.get(platform)
      if (s && s.status !== 'active') return false
      states.set(platform, { status: 'halted', reason })
      halts.push({ platform, reason, runId })
      return true
    },
    async takeNavigation(platform, d, limit) {
      const u = day(platform, d)
      if (u.navigations >= limit) return false
      u.navigations++
      return true
    },
    async addScrolls(platform, d, n) {
      day(platform, d).scrolls += n
    },
    async visits(platform) {
      return [...visits.values()].filter((v) => v.platform === platform)
    },
    async recordVisit(v) {
      const prev = visits.get(v.targetId)
      visits.set(v.targetId, {
        targetId: v.targetId,
        platform: v.platform,
        lastVisitedAt: v.at,
        lastOutcome: v.outcome,
        consecutiveFailures: v.failed ? (prev?.consecutiveFailures ?? 0) + 1 : 0,
        nextDueAt: v.nextDueAt,
      })
    },
  }
  return store
}
