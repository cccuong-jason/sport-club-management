import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { decodeLine, MAIN_ROADS, mainRoads, valhallaRouter } from '../../src/routing/valhalla'

/*
 * The router client (ADR 0067) on real answers of Valhalla 3.9.3 (motor_scooter) over Geofabrik's
 * Vietnam extract of 9 Dec 2026, trimmed to the fields that are read.
 */

const answer = (city: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', `${city}.json`), 'utf8'))
const responds = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }))

const from = { lat: 10.729, lng: 106.72 }
const to = { lat: 10.850123, lng: 106.771456 }
const ask = (f: typeof fetch, timeoutMs?: number) =>
  valhallaRouter({ url: 'http://router.test:8002', fetch: f, timeoutMs }).route(from, to)

describe('valhallaRouter', () => {
  test.each([
    ['ho-chi-minh-city', 19_781, [106, 107], [10, 11]],
    ['ha-noi', 8508, [105, 106], [20, 22]],
  ])('%s: metres, a line and the main roads', async (city, metres, lng, lat) => {
    const r = await ask(responds(answer(city)))
    if (typeof r === 'string') throw new Error(r)
    expect(r.metres).toBe(metres)
    expect(r.line.length).toBeGreaterThan(50)
    for (const [x, y] of r.line) {
      expect(x).toBeGreaterThan(lng[0]!)
      expect(x).toBeLessThan(lng[1]!)
      expect(y).toBeGreaterThan(lat[0]!)
      expect(y).toBeLessThan(lat[1]!)
    }
    expect(r.roads.length).toBeGreaterThanOrEqual(3)
    expect(r.roads.length).toBeLessThanOrEqual(MAIN_ROADS)
    // Nothing is lost when small pieces join: the roads add up to the trip.
    const sum = r.roads.reduce((s, x) => s + x.metres, 0)
    expect(Math.abs(sum - metres)).toBeLessThan(20)
    expect(new Set(r.roads.map((x) => x.name)).size).toBe(r.roads.length)
  })

  test('the positions go in the body, never in the address (Valhalla logs addresses)', async () => {
    const f = responds(answer('ha-noi'))
    await ask(f)
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe('http://router.test:8002/route')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(init!.body as string)).toMatchObject({
      costing: 'motor_scooter',
      locations: [
        { lat: from.lat, lon: from.lng },
        { lat: to.lat, lon: to.lng },
      ],
    })
  })

  test('no way between them is not the same as no router', async () => {
    expect(await ask(responds({ error_code: 442, error: 'No path' }, 400))).toBe('no_route')
    expect(await ask(responds({ error_code: 171, error: 'No edges' }, 400))).toBe('no_route')
    expect(await ask(responds({ error_code: 100, error: 'Bad JSON' }, 400))).toBe('unavailable')
    expect(await ask(responds({}, 500))).toBe('unavailable')
    expect(await ask(responds({ trip: 'nonsense' }))).toBe('unavailable')
  })

  test('down, slow or talking nonsense: unavailable, without a word in the log', async () => {
    const said = ['log', 'warn', 'error', 'info'].map((m) =>
      vi.spyOn(console, m as 'log').mockImplementation(() => {}),
    )
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError('connect ECONNREFUSED 10.729,106.72')
    })
    expect(await ask(down)).toBe('unavailable')
    expect(await ask(vi.fn<typeof fetch>(async () => new Response('<html>')))).toBe('unavailable')
    const slow = vi.fn<typeof fetch>(
      (_u, init) =>
        new Promise((_, no) =>
          init!.signal!.addEventListener('abort', () => no(init!.signal!.reason as Error)),
        ),
    )
    expect(await ask(slow, 20)).toBe('unavailable')
    for (const s of said) {
      expect(s).not.toHaveBeenCalled()
      s.mockRestore()
    }
  })
})

describe('mainRoads', () => {
  const m = (name: string | null, km: number, type = 10) => ({
    type,
    length: km,
    ...(name ? { street_names: [name] } : {}),
  })
  test('pieces of one road join; a lane and an unnamed piece go with the road before', () => {
    expect(
      mainRoads([
        m(null, 0.03, 1),
        m('A', 1, 15),
        m('Bridge', 0.05),
        m('A', 1.2),
        m('B', 2, 10),
        m(null, 0.02),
      ]),
    ).toEqual([
      { name: 'A', metres: 2280, turn: 'straight' },
      { name: 'B', metres: 2020, turn: 'right' },
    ])
  })
  test('at most a handful, the longest; the start keeps "straight"', () => {
    const roads = mainRoads(Array.from({ length: 20 }, (_, i) => m(`R${i}`, 1 + i / 100, 15)))
    expect(roads).toHaveLength(MAIN_ROADS)
    expect(roads[0]!.turn).toBe('straight')
  })
  test("a street's own name before its highway number", () => {
    const names = (n: string[]) => mainRoads([{ type: 1, length: 1, street_names: n }])[0]!.name
    expect(names(['QL.6', 'Nguyen Trai'])).toBe('Nguyen Trai')
    expect(names(['QL.6'])).toBe('QL.6')
  })
  test('a trip on unnamed lanes has no list', () => {
    expect(mainRoads([m(null, 0.4), m(null, 0.1)])).toEqual([])
  })
})

test('decodeLine: [lng, lat] at five decimals; a broken line is empty', () => {
  // The format's own example, with six decimals.
  expect(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
    [-12.02, 3.85],
    [-12.095, 4.07],
    [-12.6453, 4.3252],
  ])
  expect(decodeLine('_p~iF~')).toEqual([])
})

describe('times', () => {
  const cell = (distance: number | null, time: number | null) => ({ distance, time })
  const times = (f: typeof fetch, timeoutMs?: number) =>
    valhallaRouter({ url: 'http://router.test:8002', fetch: f, timeoutMs }).times([from], [to, to])

  test('every start to every end in one request, positions in the body', async () => {
    const f = responds({ sources_to_targets: [[cell(5.21, 731), cell(null, null)]] })
    expect(await times(f)).toEqual([[{ metres: 5210, seconds: 731 }, null]])
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = f.mock.calls[0]!
    expect(url).toBe('http://router.test:8002/sources_to_targets')
    expect(JSON.parse(init!.body as string)).toMatchObject({
      costing: 'motor_scooter',
      sources: [{ lat: from.lat, lon: from.lng }],
      targets: [{ lat: to.lat }, { lat: to.lat }],
      costing_options: { motor_scooter: { top_speed: 25 } },
    })
  })

  test('anything but a whole answer is unavailable, in time', async () => {
    const answers: unknown[] = [
      {},
      { sources_to_targets: [] },
      { sources_to_targets: [[cell(1, 1)]] },
      { sources_to_targets: [[cell(1, 1), { distance: 'x', time: 1 }]] },
    ]
    for (const a of answers) expect(await times(responds(a))).toBe('unavailable')
    expect(await times(responds({ error_code: 154 }, 400))).toBe('unavailable')
    const hangs: typeof fetch = (_, init) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))
      })
    expect(await times(hangs, 20)).toBe('unavailable')
  })
})
