/*
 * Adaptive recrawl (ADR 0036). Every frontier entry (a page) and every discovery unit (a cell,
 * a locality, an area) has its own recrawl interval. A run that saw a tracked field change
 * (price, hours, phone, Zalo, a closure or opening hint) halves it and raises the page's
 * priority; a run that saw nothing new multiplies it by 1.5. The interval always stays within
 * the source's bounds, so a page that changes every day is still read at most daily and one
 * that never changes is still read now and then.
 *
 * A run adapts a row once: the row remembers which run adapted it, the interval before that
 * run, and whether the run saw a change. A retried job, a second document of the same unit,
 * or an "unchanged" after a "changed" in the same run changes nothing; a "changed" after an
 * "unchanged" in the same run upgrades the outcome from the remembered interval.
 *
 * Pure. The same function as @scm/crawler's schedule.ts (the in-memory stores use that one, the
 * Postgres stores this one); a worker test checks they agree on random inputs.
 */

export const ADAPTIVE_RECRAWL = {
  changedFactor: 0.5,
  unchangedFactor: 1.5,
  /** Default lower bound: a day, or the base interval when that is shorter. */
  defaultMinHours: 24,
  /** Default upper bound: this many base intervals. */
  maxMultiple: 4,
  /** Hard limits of any interval (the CHECK on recrawl_hours). */
  floorHours: 1,
  ceilingHours: 87_600,
  priorityStep: 10,
  maxPriority: 100,
} as const

export type RecrawlBounds = { baseHours: number; minHours: number; maxHours: number }

export type AdaptState = {
  recrawlHours: number | null
  unchangedStreak: number
  changeCount: number
  lastChangedAt: string | null
  adaptedRunId: string | null
  adaptBaseHours: number | null
  adaptChanged: boolean
  /** Frontier entries only. */
  priority?: number
}

const P = ADAPTIVE_RECRAWL

const positiveInt = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Bounds from the source's recrawl days and optional settings `recrawlMinHours` and
 * `recrawlMaxHours`: min <= base <= max, all within the hard limits.
 */
export function recrawlBounds(
  recrawlDays: number,
  settings: Record<string, unknown> = {},
): RecrawlBounds {
  const days = Number.isFinite(recrawlDays) && recrawlDays > 0 ? recrawlDays : 30
  const baseHours = clamp(Math.round(days * 24), P.floorHours, P.ceilingHours)
  const minSetting = positiveInt(settings.recrawlMinHours)
  const maxSetting = positiveInt(settings.recrawlMaxHours)
  const minHours = clamp(
    minSetting ?? Math.min(P.defaultMinHours, baseHours),
    P.floorHours,
    baseHours,
  )
  const maxHours = clamp(maxSetting ?? baseHours * P.maxMultiple, baseHours, P.ceilingHours)
  return { baseHours, minHours, maxHours }
}

/** The interval a row has now (its own, or the base), within the bounds. */
export function currentHours(state: Pick<AdaptState, 'recrawlHours'>, b: RecrawlBounds): number {
  return clamp(Math.round(state.recrawlHours ?? b.baseHours), b.minHours, b.maxHours)
}

const step = (hours: number, changed: boolean, b: RecrawlBounds) =>
  clamp(Math.round(hours * (changed ? P.changedFactor : P.unchangedFactor)), b.minHours, b.maxHours)

const bump = (priority: number | undefined) =>
  priority === undefined ? undefined : Math.min(P.maxPriority, priority + P.priorityStep)

/**
 * The state after a run's outcome. `write` is false when nothing changes (the run already
 * adapted the row with this or a stronger outcome).
 */
export function adaptRecrawl(
  state: AdaptState,
  input: { runId: string; changed: boolean; bounds: RecrawlBounds; now: Date },
): { state: AdaptState; write: boolean } {
  const at = input.now.toISOString()
  if (state.adaptedRunId === input.runId) {
    if (state.adaptChanged || !input.changed) return { state, write: false }
    const base = currentHours({ recrawlHours: state.adaptBaseHours }, input.bounds)
    return {
      write: true,
      state: {
        ...state,
        recrawlHours: step(base, true, input.bounds),
        unchangedStreak: 0,
        changeCount: state.changeCount + 1,
        lastChangedAt: at,
        adaptChanged: true,
        priority: bump(state.priority),
      },
    }
  }
  const current = currentHours(state, input.bounds)
  const changed = input.changed
  return {
    write: true,
    state: {
      ...state,
      recrawlHours: step(current, changed, input.bounds),
      unchangedStreak: changed ? 0 : state.unchangedStreak + 1,
      changeCount: state.changeCount + (changed ? 1 : 0),
      lastChangedAt: changed ? at : state.lastChangedAt,
      adaptedRunId: input.runId,
      adaptBaseHours: current,
      adaptChanged: changed,
      priority: changed ? bump(state.priority) : state.priority,
    },
  }
}

/** When a row is due: `hours` after its anchor (last fetch or finish), else after now. */
export function dueAfter(anchor: string | null, hours: number, now: Date): string {
  const t = anchor ? Date.parse(anchor) : now.getTime()
  return new Date((Number.isFinite(t) ? t : now.getTime()) + hours * 3_600_000).toISOString()
}

/** A fresh row's adaptive state. */
export const INITIAL_ADAPT_STATE: AdaptState = {
  recrawlHours: null,
  unchangedStreak: 0,
  changeCount: 0,
  lastChangedAt: null,
  adaptedRunId: null,
  adaptBaseHours: null,
  adaptChanged: false,
}
