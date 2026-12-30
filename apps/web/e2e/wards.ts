import {
  createGame,
  ingestCandidate,
  joinGame,
  runGameSweep,
  upsertUserFromIdentity,
  type Database,
  type VenueActor,
} from '@scm/core'

/*
 * What "My map" and the meeting point show in e2e (ADR 0077): somebody who really played, a venue between
 * two wards, and one nearby that is still on probation.
 */

const HOUR = 3_600_000
/** In the squares of e2e/areas.ts. */
const PHU_NHUAN = { lat: 10.803, lng: 106.68 }
const QUIET = { lat: 10.71, lng: 106.61 }
/** Rarely offered, so that the other specs' venues stay out of the answer. */
export const MEET_SPORT = 'table_tennis'
export const MEET_VENUES = ['Halfway Table Tennis', 'North Table Tennis', 'South Table Tennis']

const RUMOURED = 'Rumoured Table Tennis'
type Client = { $client: { query(q: string, p: unknown[]): Promise<unknown> } }

export async function seedWards(db: Database, now = new Date()) {
  const walker = await upsertUserFromIdentity(db, {
    clerkId: 'e2e_walker',
    email: 'walker@e2e.test',
    name: 'Mai Walker',
  })
  const host = await upsertUserFromIdentity(db, {
    clerkId: 'e2e_ward_host',
    email: 'ward-host@e2e.test',
    name: 'Ward Host',
  })
  await upsertUserFromIdentity(db, {
    clerkId: 'e2e_stay_home',
    email: 'stay-home@e2e.test',
    name: 'New Here',
  })
  const before = (hours: number) => new Date(now.getTime() - hours * HOUR)
  const played = [
    ...Array.from({ length: 5 }, () => ({ venueName: 'Old Mill Hall', venueLocation: PHU_NHUAN })),
    { venueName: 'Quiet Hall', venueLocation: QUIET },
    { venueName: 'Somewhere Hall', venueLocation: null },
  ]
  for (const [i, place] of played.entries()) {
    const start = 24 * 40 + 48 * i
    const game = await createGame(
      db,
      { userId: host.id },
      {
        sport: 'badminton',
        format: 'open_session',
        ...place,
        startsAt: before(start).toISOString(),
        endsAt: before(start - 2).toISOString(),
        capacity: 4,
      },
      before(start + 72),
    )
    await joinGame(db, { userId: walker.id }, game.id, {}, before(start + 60))
  }
  await runGameSweep(db, { now })

  const actor: VenueActor = { kind: 'service', id: 'crawler' }
  const seen = before(24)
  const hidden: string[] = []
  for (const [name, source, lat, lng] of [
    [MEET_VENUES[0]!, 'google_places', 10.755, 106.645],
    [MEET_VENUES[1]!, 'google_places', 10.79, 106.665],
    [MEET_VENUES[2]!, 'google_places', 10.722, 106.625],
    // On probation (below): it must never be proposed.
    [RUMOURED, 'google_places', 10.757, 106.648],
  ] as const) {
    const meta = {
      source,
      sourceRef: name,
      observedAt: seen.toISOString(),
      fetchedAt: seen.toISOString(),
      evidenceKey: null,
      extractor: 'e2e',
      extractorConfidence: 1,
    }
    const { venueId } = await ingestCandidate(
      db,
      actor,
      {
        source,
        sourceRef: name,
        fetchedAt: seen.toISOString(),
        observations: [
          { ...meta, field: 'name', value: name },
          { ...meta, field: 'location', value: { lat, lng, accuracyM: 10 } },
          {
            ...meta,
            field: 'sport',
            value: { sport: MEET_SPORT, attr: 'offered', value: true },
          },
        ],
      },
      { now: seen },
    )
    if (name === RUMOURED && venueId) hidden.push(venueId)
  }
  await (db as unknown as Client).$client.query(
    'update venues set publishable = false where id = any($1::uuid[])',
    [hidden],
  )
}
