import { AREAS } from '@/lib/cities'
import { areaAt, frameOf, layoutMap, MAP_H, MAP_W, type MapGame } from '@/lib/city-map'
import { CITY_SHAPES } from '@/lib/city-shapes'

const city = CITY_SHAPES['ho-chi-minh-city']
const areas = AREAS.filter((a) => a.city === 'ho-chi-minh-city').map((a) => ({
  ...a,
  label: a.id,
}))
const near = (id: string, dLat = 0, dLng = 0) => {
  const { lat, lng } = areas.find((a) => a.id === id)!
  return { lat: lat + dLat, lng: lng + dLng }
}
const game = (id: string, area: string, dLat = 0, dLng = 0, sport = 'football'): MapGame => ({
  id,
  sport,
  area,
  at: near(area, dLat, dLng),
})
const lay = (
  games: MapGame[],
  best: string | null = games[0]?.id ?? null,
  chosen: string | null = null,
) =>
  layoutMap({
    city,
    frame: frameOf(
      city,
      games.map((g) => g.at),
    ),
    games,
    best,
    areas,
    chosen,
    me: null,
  })

const CITY_GAMES = [
  game('a', 'go-vap', 0.01),
  game('b', 'phu-nhuan', -0.005, 0.004, 'badminton'),
  game('c', 'binh-thanh', 0.009, -0.007, 'pickleball'),
  game('d', 'tan-binh', -0.008, 0.006),
  game('e', 'quan-10', -0.004, -0.006, 'basketball'),
  game('f', 'quan-7', 0.01, -0.008),
  game('g', 'thu-duc', -0.01, -0.01, 'tennis'),
]

test('no name lies on a ball, on the kit or on another name', () => {
  for (const best of CITY_GAMES) {
    const { pins, best: top, kit, names } = lay(CITY_GAMES, best.id)
    const boxes = names.map((n) => {
      const w = n.id.length * 7.6
      return { x: n.x - w / 2, y: n.y - 10, w, h: 20 }
    })
    const things = [
      ...[...pins, top!].map((p) => ({ x: p.x - 17, y: p.y - 17, w: 34, h: 34 })),
      { x: kit.x - kit.h * 0.2, y: kit.y - kit.h, w: kit.h * 0.4, h: kit.h },
      ...boxes,
    ]
    for (const b of boxes)
      for (const o of things) {
        if (o === b) continue
        const hit = b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h
        expect(hit, `${best.id}: ${JSON.stringify([b, o])}`).toBe(false)
      }
  }
})

test('only areas with games are named, a few, each at its centre or by its own ball', () => {
  const frame = frameOf(
    city,
    CITY_GAMES.map((g) => g.at),
  )
  const { names } = lay(CITY_GAMES)
  expect(names.length).toBeGreaterThan(2)
  expect(names.length).toBeLessThanOrEqual(5)
  const at = (p: { lat: number; lng: number }) => ({
    x: (((p.lng - city.box.w) / (city.box.e - city.box.w)) * city.width - frame.x) / frame.w,
    y: (((city.box.n - p.lat) / (city.box.n - city.box.s)) * city.height - frame.y) / frame.h,
  })
  for (const n of names) {
    const a = areas.find((x) => x.id === n.id)!
    const own = CITY_GAMES.filter((g) => g.area === n.id)
    expect(own.length, n.id).toBeGreaterThan(0)
    const off = (p: { lat: number; lng: number }) =>
      Math.hypot(at(p).x * MAP_W - n.x, at(p).y * MAP_H - n.y)
    expect(off(a) <= 15 || own.some((g) => off(g.at) <= 35), n.id).toBe(true)
  }
})

test('close balls are one group that holds every game; the answer leads its own', () => {
  const l = lay([
    game('a', 'go-vap'),
    game('b', 'go-vap', 0.0004, 0, 'badminton'),
    game('c', 'quan-7'),
  ])
  expect(l.best).toMatchObject({ ids: ['a', 'b'], sports: ['football', 'badminton'] })
  expect(l.pins.map((p) => p.ids)).toEqual([['c']])
})

test('the kit never stands on the answer, and few games make it bigger', () => {
  const few = lay(CITY_GAMES.slice(0, 2))
  const many = lay(CITY_GAMES)
  expect(few.kit.h).toBeGreaterThan(many.kit.h)
  for (const l of [few, many]) expect(Math.abs(l.kit.x - l.best!.x)).toBeGreaterThan(35)
})

test('without games: the kit alone, in the chosen area when there is one', () => {
  const none = lay([])
  expect(none.best).toBeNull()
  expect(none.pins).toEqual([])
  // It asks where they play, so it names a few places.
  expect(none.names.length).toBeGreaterThan(0)
  expect(none.names.length).toBeLessThanOrEqual(5)
  const there = lay([], null, 'go-vap')
  expect(there.names.concat([]).length).toBeGreaterThan(0)
  expect(there.kit.x).not.toBe(none.kit.x)
})

test('the window holds every game and stays on the drawing', () => {
  const f = frameOf(
    city,
    CITY_GAMES.map((g) => g.at),
  )
  expect(f.x).toBeGreaterThanOrEqual(0)
  expect(f.y).toBeGreaterThanOrEqual(0)
  expect(f.x + f.w).toBeLessThanOrEqual(city.width + 0.01)
  expect(f.y + f.h).toBeLessThanOrEqual(city.height + 0.01)
  const l = lay(CITY_GAMES)
  expect([...l.pins, l.best!].flatMap((p) => p.ids).sort()).toEqual(CITY_GAMES.map((g) => g.id))
})

test('a tap picks the nearest area', () => {
  const frame = { x: 0, y: 0, w: city.width, h: city.height }
  const a = near('quan-7')
  const at = {
    x: (a.lng - city.box.w) / (city.box.e - city.box.w),
    y: (city.box.n - a.lat) / (city.box.n - city.box.s),
  }
  expect(areaAt(city, frame, areas, at)?.id).toBe('quan-7')
})

test('the drawn cities are where they are: known places, within a kilometre or two', () => {
  const known = {
    'quan-1': [10.776, 106.7],
    'go-vap': [10.838, 106.668],
    'hoan-kiem': [21.028, 105.852],
    'cau-giay': [21.035, 105.792],
  } as const
  for (const [id, [lat, lng]] of Object.entries(known)) {
    const a = AREAS.find((x) => x.id === id)!
    expect(Math.abs(a.lat - lat), id).toBeLessThan(0.015)
    expect(Math.abs(a.lng - lng), id).toBeLessThan(0.015)
  }
})
