import type { PlaceState } from '@scm/contract'

/*
 * What waits for the player on Home (ADR 0062): a place kept for them, matches and events they
 * have not answered, people who ask to join their games, strengths to choose for those they played with. Pure: the page gives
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

export type Need<I, G, S = never> =
  | { kind: 'offer' | 'requests'; key: string; mine: G }
  | { kind: 'match' | 'event'; key: string; item: I }
  | { kind: 'rate'; key: string; played: S }

/**
 * An offered place first, for it lapses; then answers by date, requests, and strengths. The match
 * in the hero is answered there, not a second time here.
 */
export function needsOf<I extends Item, G extends Mine, S extends { source: string; id: string }>({
  agenda,
  mine,
  rate,
  hero,
  now,
}: {
  agenda: readonly I[]
  mine: readonly G[]
  /** Games and matches with strengths still to choose. */
  rate: readonly S[]
  /** The key of the item in the hero. */
  hero: string | null
  now: Date
}): Need<I, G, S>[] {
  const live = mine.filter(
    ({ game }) => game.status !== 'cancelled' && Date.parse(game.startsAt) > now.getTime(),
  )
  const answers = agenda.flatMap((item): Need<I, G, S>[] => {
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
      .map((g): Need<I, G, S> => ({ kind: 'offer', key: `offer:${g.game.id}`, mine: g })),
    ...answers,
    ...live
      .filter((g) => g.role === 'organiser' && g.pendingRequests > 0)
      .map((g): Need<I, G, S> => ({ kind: 'requests', key: `requests:${g.game.id}`, mine: g })),
    ...rate.map((s): Need<I, G, S> => ({
      kind: 'rate',
      key: `rate:${s.source}:${s.id}`,
      played: s,
    })),
  ]
}
