/**
 * Scoring rules for MVP votes and attendance. These numbers are the single
 * source of truth; UI copy that explains the scale must read SCORING.
 */
export const SCORING = {
  placement: { 1: 3, 2: 2, 3: 1 },
  attendance: { present: 2, absent: 0, unexpected: 0 },
  /** Season table weighs attendance at a quarter of its raw value. */
  seasonAttendanceDivisor: 4,
} as const

export type Placement = 1 | 2 | 3
export type AttendanceStatus = keyof typeof SCORING.attendance

export type PlayerTally = {
  playerId: string
  total: number
  firsts: number
  seconds: number
  thirds: number
}

export function placementPoints(p: Placement): number {
  return SCORING.placement[p]
}

export function attendancePoint(status: AttendanceStatus): number {
  return SCORING.attendance[status]
}

export function tallyVotes(votes: ReadonlyArray<{ playerId: string; placement: Placement }>) {
  const map = new Map<string, Omit<PlayerTally, 'playerId'>>()
  for (const v of votes) {
    const cur = map.get(v.playerId) ?? { total: 0, firsts: 0, seconds: 0, thirds: 0 }
    cur.total += placementPoints(v.placement)
    if (v.placement === 1) cur.firsts++
    if (v.placement === 2) cur.seconds++
    if (v.placement === 3) cur.thirds++
    map.set(v.playerId, cur)
  }
  return Array.from(map.entries()).map(([playerId, s]): PlayerTally => ({ playerId, ...s }))
}

/** Sorts by total, then firsts, seconds, thirds, then player id for stability. Returns a new array. */
export function sortWithTiebreakers<T extends PlayerTally>(entries: ReadonlyArray<T>): T[] {
  return [...entries].sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total
    if (b.firsts !== a.firsts) return b.firsts - a.firsts
    if (b.seconds !== a.seconds) return b.seconds - a.seconds
    if (b.thirds !== a.thirds) return b.thirds - a.thirds
    return a.playerId.localeCompare(b.playerId)
  })
}
