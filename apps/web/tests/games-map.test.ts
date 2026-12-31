import {
  boxAround,
  boxContains,
  closingSoon,
  dateStrip,
  dayWindow,
  fetchBox,
  inBox,
  mergeList,
  mergePins,
  parseDay,
  pinFor,
  pinKeyOf,
  pinSport,
  tooWide,
  vnDayKey,
} from '@/lib/games-map'
import {
  clusterPins,
  expansionZoom,
  fanOffset,
  markerBox,
  MARKER_GAP_PX,
  worldPx,
} from '@/lib/map-clusters'
import { peekPin } from '@/components/games-map/PeekCard'

const view = { minLat: 10.7, minLng: 106.6, maxLat: 10.8, maxLng: 106.7 }

describe('boxes', () => {
  test('fetchBox grows the view by a quarter on each side and contains it', () => {
    const b = fetchBox(view, 2)
    expect(b).toEqual({ minLat: 10.675, minLng: 106.575, maxLat: 10.825, maxLng: 106.725 })
    expect(boxContains(b, view)).toBe(true)
  })

  test('fetchBox never asks for more than the API limit', () => {
    const wide = { minLat: 9, minLng: 105, maxLat: 12, maxLng: 108 }
    const b = fetchBox(wide, 2)
    expect(b.maxLat - b.minLat).toBeCloseTo(2)
    expect(b.maxLng - b.minLng).toBeCloseTo(2)
    expect(tooWide(wide, 2)).toBe(true)
    expect(tooWide(view, 2)).toBe(false)
  })

  test('boxAround widens longitude for the latitude', () => {
    const b = boxAround({ lat: 21.03, lng: 105.85 }, 0.05)
    expect(b.maxLat - b.minLat).toBeCloseTo(0.1)
    expect(b.maxLng - b.minLng).toBeGreaterThan(0.1)
    expect(inBox(b, { lat: 21.03, lng: 105.85 })).toBe(true)
  })
})

describe('days', () => {
  // 2026-12-21 23:30 in Vietnam.
  const now = new Date('2026-12-21T16:30:00Z')

  test('day keys are Vietnam dates', () => {
    expect(vnDayKey(now)).toBe('2026-12-21')
    expect(vnDayKey(new Date('2026-12-21T17:00:00Z'))).toBe('2026-12-22')
  })

  test('the strip starts today and runs 14 days', () => {
    const strip = dateStrip(now, 14)
    expect(strip).toHaveLength(14)
    expect(strip[0]).toBe('2026-12-21')
    expect(strip[13]).toBe('2027-01-03')
  })

  test('parseDay accepts only strip days', () => {
    expect(parseDay('2026-12-25', now, 14)).toBe('2026-12-25')
    expect(parseDay('2026-12-20', now, 14)).toBeNull()
    expect(parseDay('2027-01-04', now, 14)).toBeNull()
    expect(parseDay('tomorrow', now, 14)).toBeNull()
    expect(parseDay(undefined, now, 14)).toBeNull()
  })

  test('dayWindow is one Vietnam day', () => {
    expect(dayWindow('2026-12-21')).toEqual({
      from: '2026-12-21T00:00:00+07:00',
      to: '2026-12-22T00:00:00+07:00',
    })
  })
})

describe('pins', () => {
  const pins = [
    { key: 'v:venue-1', location: { lat: 10.78, lng: 106.69 } },
    { key: 'p:10.7700,106.6500', location: { lat: 10.77, lng: 106.65 } },
  ]

  test('pin keys follow core: venue id, else the position at 4 decimals', () => {
    expect(pinKeyOf({ venueId: 'venue-1', location: null })).toBe('v:venue-1')
    expect(pinKeyOf({ venueId: null, location: { lat: 10.77, lng: 106.65 } })).toBe(
      'p:10.7700,106.6500',
    )
    expect(pinKeyOf({ venueId: null, location: null })).toBeNull()
  })

  test('pinFor matches exactly, else the nearest place pin within 25 m', () => {
    expect(pinFor(pins, { venueId: 'venue-1', location: null })?.key).toBe('v:venue-1')
    expect(pinFor(pins, { venueId: null, location: { lat: 10.77005, lng: 106.65 } })?.key).toBe(
      'p:10.7700,106.6500',
    )
    expect(pinFor(pins, { venueId: null, location: { lat: 10.771, lng: 106.65 } })).toBeNull()
    expect(pinFor(pins, { venueId: 'venue-2', location: { lat: 10.78, lng: 106.69 } })).toBeNull()
  })

  test('closing soon: the last moment to take the game is less than 2 hours away', () => {
    const now = new Date('2026-12-21T10:00:00Z')
    expect(closingSoon({ closesAt: '2026-12-21T11:59:00Z' }, now)).toBe(true)
    expect(closingSoon({ closesAt: '2026-12-21T12:01:00Z' }, now)).toBe(false)
    expect(closingSoon({ closesAt: '2026-12-21T09:59:00Z' }, now)).toBe(false)
  })
})

describe('mergePins', () => {
  const at = { lat: 10.78, lng: 106.7 }
  const match = (key: string, startsAt: string, sports: [string, number][], fits = true) => ({
    key,
    venueId: null,
    venueStatus: null,
    venueName: 'Pitch',
    location: at,
    count: sports.reduce((n, [, c]) => n + c, 0),
    sports: sports.map(([sport, count]) => ({ sport, count })),
    fitsLevel: fits,
    next: {
      postId: `post-${key}`,
      hostClubName: 'Host FC',
      startsAt,
      acceptBy: new Date(Date.parse(startsAt) - 3 * 3_600_000).toISOString(),
      sport: sports[0]![0],
      pitchType: null,
      guestFee: 300_000,
      levelMin: 2,
      levelMax: 3,
    },
  })
  const game = (key: string, startsAt: string, sports: [string, number][]) => ({
    key,
    venueId: null,
    venueStatus: null,
    venueName: '',
    district: null,
    location: at,
    count: sports.reduce((n, [, c]) => n + c, 0),
    free: 1,
    sports: sports.map(([sport, count]) => ({ sport, count })),
    fitsLevel: null,
    next: {
      gameId: `game-${key}`,
      startsAt,
      sport: sports[0]![0],
      format: 'open_session' as const,
      placesLeft: 3,
      pricePerPerson: 60_000,
    },
  })

  test('a pin shows its busiest sport; on a tie, the next game sport, as its popup does', () => {
    const soon = '2026-12-23T12:00:00Z'
    const later = '2026-12-24T12:00:00Z'
    const [tie] = mergePins(
      [match('k', later, [['badminton', 1]])],
      [game('k', soon, [['basketball', 1]])],
    )
    expect(tie!.next.sport).toBe('basketball')
    expect(pinSport(tie!)).toBe('basketball')
    const [busy] = mergePins(
      [match('k', later, [['badminton', 2]])],
      [game('k', soon, [['basketball', 1]])],
    )
    expect(pinSport(busy!)).toBe('badminton')
  })

  test('the peek card shows the soonest place, or the nearest once the player shared it', () => {
    const [soon] = mergePins([], [game('a', '2026-12-23T12:00:00Z', [['futsal', 1]])])
    const [later] = mergePins([], [game('b', '2026-12-24T12:00:00Z', [['futsal', 1]])])
    const far = { ...soon!, location: { lat: 10.9, lng: 106.8 } }
    const near = { ...later!, location: { lat: 10.78, lng: 106.7 } }
    expect(peekPin([near, far], null)).toBe(far)
    expect(peekPin([far, near], { lat: 10.781, lng: 106.701 })).toBe(near)
    expect(peekPin([], null)).toBeNull()
  })

  test('a place with both kinds is one pin with the counts and sports added', () => {
    const [pin, ...rest] = mergePins(
      [match('p:1', '2026-12-22T12:00:00Z', [['football', 2]])],
      [
        game('p:1', '2026-12-22T11:00:00Z', [
          ['badminton', 2],
          ['football', 1],
        ]),
      ],
    )
    expect(rest).toEqual([])
    expect(pin).toMatchObject({
      key: 'p:1',
      venueName: 'Pitch',
      count: 5,
      // Both matches look for a team; of the three games one has a free place.
      free: 3,
      games: 3,
      fitsLevel: true,
      sports: [
        { sport: 'football', count: 3 },
        { sport: 'badminton', count: 2 },
      ],
      // The game is sooner: it is the popup's next game, and a player can join until kick-off.
      next: { kind: 'game', id: 'game-p:1', closesAt: '2026-12-22T11:00:00Z' },
    })
  })

  test('the sooner match stays next; separate places stay apart, soonest first', () => {
    const pins = mergePins(
      [
        match('p:1', '2026-12-22T10:00:00Z', [['football', 1]]),
        match('p:2', '2026-12-23T10:00:00Z', [['futsal', 1]], false),
      ],
      [
        game('p:1', '2026-12-22T11:00:00Z', [['football', 1]]),
        game('p:3', '2026-12-22T18:00:00Z', [['pickleball', 1]]),
      ],
    )
    expect(pins.map((p) => [p.key, p.count, p.games, p.next.kind])).toEqual([
      ['p:1', 2, 1, 'match'],
      ['p:3', 1, 1, 'game'],
      ['p:2', 1, 0, 'match'],
    ])
    expect(pins[0]!.next).toMatchObject({
      hostName: 'Host FC',
      closesAt: '2026-12-22T07:00:00.000Z',
    })
    expect(pins[1]!.fitsLevel).toBeNull()
  })
})

describe('clusterPins', () => {
  const pin = (key: string, lat: number, lng: number, count: number, sport = 'football') => ({
    key,
    location: { lat, lng },
    count,
    sports: [{ sport, count }],
  })
  const near = [
    pin('v:a', 10.78, 106.7, 3),
    pin('v:b', 10.781, 106.701, 1, 'futsal'),
    pin('v:c', 21.03, 105.85, 2),
  ]

  test('groups places whose markers would overlap, keeps far ones apart', () => {
    const nodes = clusterPins(near, 11)
    expect(nodes).toHaveLength(2)
    const cluster = nodes.find((n) => n.kind === 'cluster')
    expect(cluster).toMatchObject({
      kind: 'cluster',
      id: 'c:v:a|v:b',
      total: 4,
      sports: [
        { sport: 'football', count: 3 },
        { sport: 'futsal', count: 1 },
      ],
    })
    expect(nodes.find((n) => n.kind === 'pin')?.id).toBe('v:c')
  })

  test('there is no zoom cut-off: places 110 m apart merge at 15, part at 16', () => {
    expect(clusterPins(near, 15).filter((n) => n.kind === 'cluster')).toHaveLength(1)
    expect(clusterPins(near, 16).every((n) => n.kind === 'pin')).toBe(true)
    expect(expansionZoom(near.slice(0, 2), 11, 18)).toBe(16)
  })

  test('places on one block never part: no expansion zoom, the map fans them out', () => {
    const block = [pin('p:1', 10.78, 106.7, 1), pin('p:2', 10.7801, 106.7, 2, 'futsal')]
    expect(clusterPins(block, 18)).toHaveLength(1)
    expect(expansionZoom(block, 17, 18)).toBeNull()
  })

  /** Fails when two drawn markers meet, gap included. */
  const expectApart = (
    pins: Parameters<typeof clusterPins>[0],
    z: number,
    look = { phone: false, unit: 5 },
  ) => {
    const boxes = clusterPins(pins, z, look).map((n) => {
      const [sports, total] = n.kind === 'pin' ? [n.pin.sports, n.pin.count] : [n.sports, n.total]
      const { w, h } = markerBox(sports.length, total, look)
      return { ...worldPx(n.location, z), w, h }
    })
    // One assertion for all pairs: an `expect` each took seconds on CI.
    const touching: string[] = []
    for (const [i, a] of boxes.entries())
      for (const [k, b] of boxes.slice(i + 1).entries()) {
        const apart =
          Math.abs(a.x - b.x) * 2 >= a.w + b.w + 2 * MARKER_GAP_PX - 0.01 ||
          Math.abs(a.y - b.y) * 2 >= a.h + b.h + 2 * MARKER_GAP_PX - 0.01
        if (!apart) touching.push(`zoom ${z}: markers ${i} and ${i + 1 + k}`)
      }
    expect(touching).toEqual([])
    return boxes.length
  }

  test('no two markers overlap at any zoom', () => {
    // A dense, uneven spread over central HCMC (a fixed sequence, not random per run).
    let seed = 7
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const pins = Array.from({ length: 160 }, (_, i) =>
      pin(`p:${i}`, 10.7 + next() ** 2 * 0.15, 106.62 + next() * 0.15, 1 + Math.floor(next() * 4)),
    )
    for (let z = 10; z <= 18; z += 0.5) expectApart(pins, z)
  })

  // The approved mock's crowded city: 90 games at 23 places (lat, lng, games, sports).
  const CITY = [
    [10.769, 106.6572, 17, 7],
    [10.7872, 106.7019, 9, 3],
    [10.8005, 106.6795, 8, 2],
    [10.7745, 106.6925, 5, 2],
    [10.7745, 106.66, 6, 2],
    [10.804, 106.7362, 6, 2],
    [10.776, 106.679, 4, 2],
    [10.7755, 106.67, 3, 1],
    [10.8035, 106.6605, 5, 2],
    [10.7905, 106.696, 4, 2],
    [10.807, 106.699, 2, 2],
    [10.769, 106.695, 2, 1],
    [10.786, 106.733, 3, 2],
    [10.82, 106.73, 2, 1],
    [10.793, 106.648, 3, 2],
    [10.77, 106.6735, 1, 1],
    [10.787, 106.684, 1, 1],
    [10.796, 106.688, 1, 1],
    [10.759, 106.703, 2, 1],
    [10.827, 106.668, 3, 2],
    [10.785, 106.643, 1, 1],
    [10.754, 106.659, 1, 1],
    [10.813, 106.718, 1, 1],
  ] as const
  const SPORTS = [
    'football',
    'badminton',
    'pickleball',
    'basketball',
    'tennis',
    'volleyball',
    'futsal',
  ]
  const city = CITY.map(([lat, lng, count, sports], i) => ({
    key: `v:${i}`,
    location: { lat, lng },
    count,
    sports: Array.from({ length: sports }, (_, k) => ({
      sport: SPORTS[(i + k) % SPORTS.length]!,
      count: Math.floor(count / sports) + (k < count % sports ? 1 : 0),
    })),
  }))

  test.each([
    ['desktop', { phone: false, unit: 5 }],
    ['phone', { phone: true, unit: 3 }],
  ])('90 games at 23 places: nothing meets and no game is lost (%s)', (_, look) => {
    expect(city.reduce((n, p) => n + p.count, 0)).toBe(90)
    for (let z = 10; z <= 18; z += 0.5) {
      expectApart(city, z, look)
      const total = clusterPins(city, z, look).reduce(
        (n, m) => n + (m.kind === 'pin' ? m.pin.count : m.total),
        0,
      )
      expect(total, `zoom ${z}`).toBe(90)
    }
    // Every place stands alone on a street map.
    expect(clusterPins(city, 16, look).every((n) => n.kind === 'pin')).toBe(true)
  })

  test('a place never moves off its own spot', () => {
    for (const n of clusterPins(city, 13))
      if (n.kind === 'pin') expect(n.location).toEqual(n.pin.location)
  })

  test('a marker has at most three balls and three sizes', () => {
    expect(markerBox(1, 1).pile.balls).toBe(1)
    expect(markerBox(7, 17).pile.balls).toBe(3)
    expect([5, 9, 26].map((n) => markerBox(3, n).pile.w)).toEqual([72, 88, 104])
  })

  test('a fan starts at the top and goes clockwise', () => {
    expect(fanOffset(0, 4, 74)).toEqual({ x: 0, y: -74 })
    expect(fanOffset(1, 4, 74)).toEqual({ x: 74, y: 0 })
  })

  test('world pixels double per zoom step on 512 px tiles', () => {
    expect(worldPx({ lat: 0, lng: 180 }, 0).x).toBe(512)
    expect(worldPx({ lat: 0, lng: 0 }, 1)).toEqual({ x: 512, y: 512 })
  })
})

describe('mergeList', () => {
  const m = (id: string, startsAt: string) =>
    ({ post: { id, startsAt, venue: { venueId: null, location: null } } }) as unknown as Parameters<
      typeof mergeList
    >[0]['items'][number]
  const g = (id: string, startsAt: string) =>
    ({
      game: { id, startsAt, venue: { venueId: null, location: null } },
      distanceM: null,
    }) as unknown as Parameters<typeof mergeList>[1]['items'][number]
  const ids = (r: ReturnType<typeof mergeList>) =>
    r.items.map((i) => (i.kind === 'match' ? i.match.post.id : i.game.game.id))

  test('soonest first, a game before a match at the same minute', () => {
    const r = mergeList(
      { items: [m('m1', '2026-12-22T10:00:00Z'), m('m2', '2026-12-22T12:00:00Z')], more: false },
      { items: [g('g1', '2026-12-22T12:00:00Z'), g('g2', '2026-12-22T08:00:00Z')], more: false },
      50,
    )
    expect(ids(r)).toEqual(['g2', 'm1', 'g1', 'm2'])
    expect(r.more).toBe(false)
  })

  test('a source with more stops the list at its last kick-off; then the cap', () => {
    const r = mergeList(
      { items: [m('m1', '2026-12-22T10:00:00Z')], more: true },
      { items: [g('g1', '2026-12-22T09:00:00Z'), g('g2', '2026-12-22T11:00:00Z')], more: false },
      50,
    )
    // g2 is after the last match fetched: a later match may come before it, so it waits.
    expect(ids(r)).toEqual(['g1', 'm1'])
    expect(r.more).toBe(true)
    const capped = mergeList(
      { items: [m('m1', '2026-12-22T10:00:00Z')], more: false },
      { items: [g('g1', '2026-12-22T09:00:00Z')], more: false },
      1,
    )
    expect(ids(capped)).toEqual(['g1'])
    expect(capped.more).toBe(true)
  })
})

test("the chosen place's marker makes room for its name, so its neighbours still keep clear", () => {
  const look = { phone: false, unit: 5, named: { key: 'a', letters: 18 } }
  const pin = (key: string, lng: number) => ({
    key,
    location: { lat: 10.8, lng },
    count: 1,
    sports: [{ sport: 'tennis', count: 1 }],
  })
  // 100 px apart at street zoom: clear of each other as plain markers, not under a long name.
  const lng = 106.7 + (100 / (512 * 2 ** 16)) * 360
  const pins = [pin('a', 106.7), pin('b', lng)]
  expect(clusterPins(pins, 16, { phone: false, unit: 5 })).toHaveLength(2)
  expect(clusterPins(pins, 16, look)).toHaveLength(1)
  expect(markerBox(1, 1, look, true).w).toBeGreaterThan(markerBox(1, 1, look).w)
  expect(markerBox(1, 1, { ...look, named: { key: 'a', letters: 90 } }, true).w).toBe(240)
})
