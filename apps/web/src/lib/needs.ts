import type { PlaceState } from '@scm/contract'

/*
 * What waits for the player on Home (ADR 0062): a place kept for them, matches and events they
 * have not answered, people who ask to join their games, teammates to rate. Pure: the page gives
 * what it has read, and draws one action for each.
 */

type Item = { key: string; startsAt: Date } & (
  | { kind: 'match'; needsAttendance: boolean }
  | { kind: 'event'; rsvpOpen: boolean; myRsvp: string | null }
  | { kind: 'game' }
)
type Mine = {
  game: { id: string; startsAt: string; status: string }
  role: 'organiser' | 'player'
  myPlace: { state: PlaceState } | null
  pendingRequests: number
}

export type Need<I, G> =
  | { kind: 'offer' | 'requests'; key: string; mine: G }
  | { kind: 'match' | 'event'; key: string; item: I }
  | { kind: 'rate'; key: string; matchId: string }

/**
 * An offered place first, for it lapses; then answers by date, requests, and ratings. The match
 * in the hero is answered there, not a second time here.
 */
export function needsOf<I extends Item, G extends Mine>({
  agenda,
  mine,
  rate,
  hero,
  now,
}: {
  agenda: readonly I[]
  mine: readonly G[]
  /** The match whose teammates can still be rated. */
  rate: string | null
  /** The key of the item in the hero. */
  hero: string | null
  now: Date
}): Need<I, G>[] {
  const live = mine.filter(
    ({ game }) => game.status !== 'cancelled' && Date.parse(game.startsAt) > now.getTime(),
  )
  const answers = agenda.flatMap((item): Need<I, G>[] => {
    if (item.key === hero) return []
    if (item.kind === 'match' && item.needsAttendance)
      return [{ kind: 'match', key: item.key, item }]
    if (item.kind === 'event' && item.rsvpOpen && item.myRsvp === null)
      return [{ kind: 'event', key: item.key, item }]
    return []
  })
  return [
    ...live
      .filter((g) => g.myPlace?.state === 'offered')
      .map((g): Need<I, G> => ({ kind: 'offer', key: `offer:${g.game.id}`, mine: g })),
    ...answers,
    ...live
      .filter((g) => g.role === 'organiser' && g.pendingRequests > 0)
      .map((g): Need<I, G> => ({ kind: 'requests', key: `requests:${g.game.id}`, mine: g })),
    ...(rate ? [{ kind: 'rate' as const, key: `rate:${rate}`, matchId: rate }] : []),
  ]
}
