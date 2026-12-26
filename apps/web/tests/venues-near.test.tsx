import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { boxCentre, type MapBox } from '@/lib/map-box'
import { distanceKm } from '@/lib/distance'
import { areaBox, CELL_REACH_KM, isAreaBox, nearest, readEnough } from '@/lib/venues-near'

const action = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/venues/actions', () => ({ venuesInAreaAction: action }))

const PLACES = [
  { lat: 21.034, lng: 105.847 },
  { lat: 10.771, lng: 106.699 },
  { lat: 8.6, lng: 104.72 },
  { lat: 23.39, lng: 105.32 },
]

describe('areaBox', () => {
  test('is the same for everybody in a cell, wherever they stand', () => {
    const cell = [0.0001, 0.007, 0.0199].flatMap((dLat) =>
      [0.0001, 0.011, 0.0199].map((dLng) => areaBox({ lat: 21.02 + dLat, lng: 105.84 + dLng })),
    )
    expect(new Set(cell.map((b) => JSON.stringify(b))).size).toBe(1)
    expect(areaBox({ lat: 21.041, lng: 105.85 })).not.toEqual(cell[0])
  })

  test('holds every place within the radius, from anywhere in the cell', () => {
    for (const p of PLACES) {
      const b = areaBox(p)
      expect(distanceKm(p, { lat: b.minLat, lng: p.lng })).toBeGreaterThan(5)
      expect(distanceKm(p, { lat: b.maxLat, lng: p.lng })).toBeGreaterThan(5)
      expect(distanceKm(p, { lat: p.lat, lng: b.minLng })).toBeGreaterThan(5)
      expect(distanceKm(p, { lat: p.lat, lng: b.maxLng })).toBeGreaterThan(5)
      expect(distanceKm(p, boxCentre(b))).toBeLessThan(CELL_REACH_KM)
    }
  })

  test('the server knows its boxes from any other', () => {
    for (const p of PLACES) expect(isAreaBox(areaBox(p))).toBe(true)
    const b = areaBox(PLACES[0]!)
    expect(isAreaBox({ ...b, minLat: b.minLat + 0.001 })).toBe(false)
    expect(isAreaBox({ minLat: 21.033, maxLat: 21.035, minLng: 105.846, maxLng: 105.848 })).toBe(
      false,
    )
    expect(isAreaBox({ minLat: NaN, maxLat: NaN, minLng: NaN, maxLng: NaN })).toBe(false)
  })
})

describe('the nearest venues', () => {
  const venue = (slug: string, lat: number, lng = 105.85) => ({ slug, at: { lat, lng } })

  test('are measured from the player: nearest first, none beyond 5 km', () => {
    const list = nearest({ lat: 21.03, lng: 105.85 }, [
      venue('far', 21.08),
      venue('b', 21.05),
      venue('a', 21.029),
    ])
    expect(list.map((v) => [v.slug, v.km.toFixed(1)])).toEqual([
      ['a', '0.1'],
      ['b', '2.2'],
    ])
  })

  test('reading on stops only when the nearest 50 are sure, for anyone in the cell', () => {
    expect(readEnough([])).toBe(false)
    expect(readEnough(Array.from({ length: 50 }, () => 1))).toBe(false)
    expect(readEnough([...Array.from({ length: 50 }, () => 1), 4.1])).toBe(false)
    expect(readEnough([...Array.from({ length: 50 }, () => 1), 4.3])).toBe(true)
    expect(readEnough([1, 6.5])).toBe(false)
    expect(readEnough([1, 6.7])).toBe(true)
  })

  test('the first pages hold the same 50 as the whole list would', () => {
    // A dense, uneven city; the order the server reads in is from the cell's centre.
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const all = Array.from({ length: 1500 }, (_, i) =>
      venue(`v${i}`, 21.03 + (random() - 0.5) * random() * 0.11, 105.85 + (random() - 0.5) * 0.11),
    )
    for (const from of [
      { lat: 21.021, lng: 105.841 },
      { lat: 21.039, lng: 105.859 },
    ]) {
      const centre = boxCentre(areaBox(from))
      const km = (v: (typeof all)[number]) => distanceKm(centre, v.at)
      const byCentre = [...all].sort((a, b) => km(a) - km(b))
      let n = 50
      while (n < all.length && !readEnough(byCentre.slice(0, n).map(km))) n += 50
      expect(n).toBeLessThan(all.length)
      expect(nearest(from, byCentre.slice(0, n)).map((v) => v.slug)).toEqual(
        nearest(from, all).map((v) => v.slug),
      )
    }
  })
})

describe('VenueFinder', () => {
  const getCurrentPosition = vi.fn()
  const rows = [
    { slug: 'b', name: 'B', at: { lat: 21.05, lng: 105.85 }, trust: null, meta: 'm' },
    { slug: 'a', name: 'A', at: { lat: 21.03, lng: 105.85 }, trust: null, meta: 'm' },
  ]
  /** Loaded again in every test, like a new page: the position is shared in memory. */
  async function open(q = '') {
    vi.resetModules()
    const { VenueFinder } = await import('@/components/venues/VenueFinder')
    render(<VenueFinder q={q} locating={null} nothing={null} />)
  }
  const press = () => userEvent.click(screen.getByRole('button', { name: /useLocation/ }))

  beforeEach(() => {
    localStorage.clear()
    history.replaceState(null, '', '/vi/venues')
    action.mockReset().mockResolvedValue(rows)
    getCurrentPosition.mockReset()
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), {
        geolocation: { getCurrentPosition },
        permissions: { query: async () => ({ state: 'prompt' }) },
      }),
    )
  })

  test('asks on a press only, sends the box of the cell, orders the answer itself', async () => {
    getCurrentPosition.mockImplementation((ok) =>
      ok({ coords: { latitude: 21.03417, longitude: 105.84683 } }),
    )
    await open('forty')
    expect(getCurrentPosition).not.toHaveBeenCalled()
    await press()
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
    expect(screen.getAllByRole('listitem').map((e) => e.textContent![0])).toEqual(['A', 'B'])
    expect(action.mock.calls.at(-1)).toEqual([areaBox({ lat: 21.034, lng: 105.847 }), 'forty'])
    const [box] = action.mock.calls.at(-1) as [MapBox]
    expect(distanceKm(boxCentre(box), { lat: 21.03417, lng: 105.84683 })).toBeGreaterThan(0.4)
    expect(location.href).toMatch(/\/vi\/venues\?q=forty$/)
    expect(JSON.stringify({ ...localStorage })).not.toContain('21.03')
  })

  test('refused: says so and asks the server for nothing', async () => {
    getCurrentPosition.mockImplementation((_ok, no) => no({ code: 1, PERMISSION_DENIED: 1 }))
    await open()
    await press()
    expect(await screen.findByRole('alert')).toHaveTextContent('locationDenied')
    expect(action).not.toHaveBeenCalled()
  })

  test('an area picked by hand stands in for the position', async () => {
    localStorage.setItem('scm-area', JSON.stringify({ name: 'Ba Dinh', lat: 21.03, lng: 105.85 }))
    await open()
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
    expect(action).toHaveBeenCalledWith(areaBox({ lat: 21.03, lng: 105.85 }), '')
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })
})
