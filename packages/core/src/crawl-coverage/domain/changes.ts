import { CrawlChangeKind, type ObservationInput, type VenueOperatingStatus } from '@scm/contract'
import { canonicalJson } from '../../venue-truth/domain/normalize'

/*
 * Change detection on re-crawls (ADR 0036). What one source reference says about the tracked
 * fields is reduced to a TrackedState (sets of canonical values); the next observation of the
 * same reference is compared with it. Pure.
 *
 * - price, hours, phone, Zalo: a change is a different non-empty set where the reference
 *   stated the field both times. A field the page omits this time is not a change (pages drop
 *   sections), and the first sighting is only the baseline.
 * - status: hints, not diffs. closure_hint when the reference now says closed or temporarily
 *   closed and did not say so before (also on first sight: one post about a closure is worth
 *   an event). opening_hint when it now says open after a closure, or on first sight when the
 *   "open" is itself a low-confidence hint from text (opening news on a social post), not a
 *   directory's default.
 */

export const CHANGE_KINDS = CrawlChangeKind.options
export type ChangeKind = CrawlChangeKind

export const TRACKED_FIELDS = ['price', 'hours', 'phone', 'zalo'] as const
export type TrackedField = (typeof TRACKED_FIELDS)[number]

export type TrackedStatus = { value: VenueOperatingStatus; confidence: number | null }

/** Canonical JSON strings per field (sorted, unique); null when the reference did not say. */
export type TrackedState = Record<TrackedField, string[] | null> & { status: TrackedStatus | null }

export type ChangeEvent = { kind: ChangeKind; before: unknown; after: unknown }

/** A status this confident or less is a hint read from text (signals.ts: 0.3). */
export const HINT_CONFIDENCE = 0.3

const FIELD_OF: Partial<Record<ObservationInput['field'], TrackedField>> = {
  price: 'price',
  opening_hours: 'hours',
  phone: 'phone',
  zalo: 'zalo',
}

type HoursRange = { days: number[]; open: string; close: string }

/** Opening hours with each range's days sorted and the ranges in a fixed order. */
function normalizeHours(value: readonly HoursRange[]): HoursRange[] {
  return value
    .map((r) => ({
      days: [...new Set(r.days)].sort((a, b) => a - b),
      open: r.open,
      close: r.close,
    }))
    .sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)))
}

const STATUS_RANK: Record<VenueOperatingStatus, number> = {
  open: 0,
  temporarily_closed: 1,
  closed: 2,
}

const closedish = (s: VenueOperatingStatus | undefined) =>
  s === 'closed' || s === 'temporarily_closed'

/** What a reference says about the tracked fields, from its observations. */
export function trackedState(observations: readonly ObservationInput[]): TrackedState {
  const sets: Record<TrackedField, Set<string>> = {
    price: new Set(),
    hours: new Set(),
    phone: new Set(),
    zalo: new Set(),
  }
  let status: TrackedStatus | null = null
  for (const o of observations) {
    if (o.field === 'status') {
      const s = { value: o.value, confidence: o.extractorConfidence }
      // The strongest claim wins (closed over temporarily closed over open), then confidence.
      if (
        !status ||
        STATUS_RANK[s.value] > STATUS_RANK[status.value] ||
        (s.value === status.value && (s.confidence ?? 1) > (status.confidence ?? 1))
      ) {
        status = s
      }
      continue
    }
    const field = FIELD_OF[o.field]
    if (!field) continue
    const value = o.field === 'opening_hours' ? normalizeHours(o.value) : o.value
    sets[field].add(canonicalJson(value))
  }
  const out = (f: TrackedField) => (sets[f].size ? [...sets[f]].sort() : null)
  return {
    price: out('price'),
    hours: out('hours'),
    phone: out('phone'),
    zalo: out('zalo'),
    status,
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((v, i) => v === b[i])

const parsed = (list: readonly string[]) => list.map((s) => JSON.parse(s) as unknown)

/** Typed changes from `prev` (null: first sighting) to `next`, in a fixed order. */
export function diffTracked(prev: TrackedState | null, next: TrackedState): ChangeEvent[] {
  const events: ChangeEvent[] = []
  if (prev) {
    for (const f of TRACKED_FIELDS) {
      const a = prev[f]
      const b = next[f]
      if (a && b && !sameSet(a, b)) {
        events.push({ kind: `${f}_changed`, before: parsed(a), after: parsed(b) })
      }
    }
  }
  const before = prev?.status?.value
  const now = next.status
  if (now && closedish(now.value) && before !== now.value) {
    events.push({ kind: 'closure_hint', before: before ?? null, after: now.value })
  } else if (now?.value === 'open') {
    const reopened = closedish(before)
    const fresh = !prev?.status && now.confidence !== null && now.confidence <= HINT_CONFIDENCE
    if (reopened || fresh)
      events.push({ kind: 'opening_hint', before: before ?? null, after: 'open' })
  }
  return events
}

/**
 * What is stored after an observation: the new values where the reference stated them, the
 * old ones where it was silent (so an omitted section does not look like a change later).
 */
export function mergeTracked(prev: TrackedState | null, next: TrackedState): TrackedState {
  if (!prev) return next
  return {
    price: next.price ?? prev.price,
    hours: next.hours ?? prev.hours,
    phone: next.phone ?? prev.phone,
    zalo: next.zalo ?? prev.zalo,
    status: next.status ?? prev.status,
  }
}

/** A stored state read back from jsonb; anything malformed is treated as no baseline. */
export function readTracked(raw: unknown): TrackedState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const list = (v: unknown): string[] | null =>
    Array.isArray(v) && v.every((s) => typeof s === 'string') ? (v as string[]) : null
  const st = r.status as { value?: unknown; confidence?: unknown } | null | undefined
  const status =
    st && typeof st === 'object' && typeof st.value === 'string' && st.value in STATUS_RANK
      ? {
          value: st.value as VenueOperatingStatus,
          confidence: typeof st.confidence === 'number' ? st.confidence : null,
        }
      : null
  return {
    price: list(r.price),
    hours: list(r.hours),
    phone: list(r.phone),
    zalo: list(r.zalo),
    status,
  }
}
