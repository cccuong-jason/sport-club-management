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
  myPlace: { state: PlaceState; offerExpiresAt?: string | null } | null
  pendingRequests: number
}

export type Need<I, G, S = never> =
  | { kind: 'offer' | 'requests'; key: string; mine: G }
  | { kind: 'match' | 'event'; key: string; item: I }
  | { kind: 'rate'; key: string; played: S }

/**
 * What is due soonest first: an offered place when it lapses, the rest when the game starts; strengths of
 * games already played come last. The match in the hero is answered there, not a second time here.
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
  type Due = { at: number; need: Need<I, G, S> }
  const answers = agenda.flatMap((item): Due[] => {
    const waits =
      item.key !== hero &&
      ((item.kind === 'match' && item.needsAttendance) ||
        (item.kind === 'event' && item.rsvpOpen && item.myRsvp === null))
    if (!waits) return []
    const kind = item.kind === 'match' ? 'match' : 'event'
    return [{ at: item.startsAt.getTime(), need: { kind, key: item.key, item } }]
  })
  const games = live.flatMap((g): Due[] => {
    const at = Date.parse(g.game.startsAt)
    if (g.myPlace?.state === 'offered')
      return [
        {
          at: g.myPlace.offerExpiresAt ? Date.parse(g.myPlace.offerExpiresAt) : at,
          need: { kind: 'offer', key: `offer:${g.game.id}`, mine: g },
        },
      ]
    return g.role === 'organiser' && g.pendingRequests > 0
      ? [{ at, need: { kind: 'requests', key: `requests:${g.game.id}`, mine: g } }]
      : []
  })
  return [
    ...[...games, ...answers].sort((a, b) => a.at - b.at).map((d) => d.need),
    ...rate.map((s): Need<I, G, S> => ({
      kind: 'rate',
      key: `rate:${s.source}:${s.id}`,
      played: s,
    })),
  ]
}
