import { HOST_RELIABILITY_MIN_HOSTED, type HostReliability } from '@scm/contract'

/** What happened to the matches or games a host was committed to (ADR 0057). */
export type HostRecord = {
  /** Went ahead as far as the host is concerned. */
  kept: number
  /** Cancelled by the host after someone had committed (excused cancellations left out). */
  cancelled: number
  /** Of those, less than HOST_LATE_CANCEL_HOURS before the start. */
  lateCancelled: number
  /** Matches the host club did not turn up to. */
  noShows: number
}

export const EMPTY_HOST_RECORD: HostRecord = {
  kept: 0,
  cancelled: 0,
  lateCancelled: 0,
  noShows: 0,
}

/** A fixed window, unlike a post's own `lateCancelHours`, so hosts compare. */
export const HOST_LATE_CANCEL_HOURS = 24

export const hostedCount = (r: HostRecord) => r.kept + r.cancelled + r.noShows

/** Kept / hosted (0..1); null before the first one. */
export function onTimeRate(r: HostRecord): number | null {
  const hosted = hostedCount(r)
  return hosted === 0 ? null : r.kept / hosted
}

/** The compact form cards show. Rounded down: one cancellation in 300 is 99, never 100. */
export function hostReliability(r: HostRecord): HostReliability {
  const hosted = hostedCount(r)
  if (hosted < HOST_RELIABILITY_MIN_HOSTED) return { kind: 'new' }
  if (r.kept === hosted) return { kind: 'never_cancelled', hosted }
  return { kind: 'rate', percent: Math.floor((r.kept * 100) / hosted), hosted }
}
