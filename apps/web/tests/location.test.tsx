import { configure, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { groupAreas } from '@/lib/areas'

/*
 * Asking for the location (ADR 0062). Every test loads the modules again, like a new page.
 */

// The sheet is a chunk of its own, loaded again in every test: a busy machine takes seconds.
configure({ asyncUtilTimeout: 10_000 })
vi.setConfig({ testTimeout: 30_000 })

const getCurrentPosition = vi.fn()
const here = { coords: { latitude: 10.776912, longitude: 106.700923 } }
const allows = () => getCurrentPosition.mockImplementation((ok) => ok(here))
const refuses = (code = 1) =>
  getCurrentPosition.mockImplementation((_ok, no) => no({ code, PERMISSION_DENIED: 1 }))
const areas = [
  {
    id: 'hcm',
    name: 'City',
    areas: [
      { name: 'City', lat: 10.777, lng: 106.701 },
      { name: 'Ward', lat: 10.8, lng: 106.7 },
    ],
  },
]

function browser(state: PermissionState | null) {
  vi.stubGlobal(
    'navigator',
    Object.assign(Object.create(navigator), {
      geolocation: { getCurrentPosition },
      permissions: state && { query: async () => ({ state }) },
    }),
  )
}

async function page() {
  vi.resetModules()
  const { LocationGate } = await import('@/components/location/LocationGate')
  const { LocationLine } = await import('@/components/location/LocationLine')
  const { Distance } = await import('@/components/match/Distance')
  return render(
    <>
      <LocationLine />
      <Distance lat={10.8} lng={106.7} />
      <LocationGate />
    </>,
  )
}
const settle = () => new Promise((r) => setTimeout(r, 50))
const sheet = () => screen.findByRole('dialog')
const stored = () => JSON.stringify({ ...localStorage })

beforeEach(() => {
  localStorage.clear()
  getCurrentPosition.mockReset()
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => areas })),
  )
})
afterEach(() => vi.unstubAllGlobals())

describe('the first visit', () => {
  test('explains first; the browser asks only on the press, and nothing is kept but "asked"', async () => {
    browser('prompt')
    allows()
    const { container } = await page()
    const dialog = await sheet()
    expect(dialog).toHaveAccessibleName('Location.title')
    expect(getCurrentPosition).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Location.allow' }))
    await waitFor(() => expect(container.querySelector('[data-distance]')).not.toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(container.querySelector('[data-location-line]')).toBeNull()
    expect(stored()).toBe('{"scm-location-asked":"1"}')
    expect(fetch).not.toHaveBeenCalled()
  })

  test('"not now" closes it for good; the quiet way stays', async () => {
    browser('prompt')
    const { unmount } = await page()
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Location.later' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    unmount()
    await page()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Location.turnOn' }))
    expect(await sheet()).toHaveAccessibleName('Location.title')
  })

  test('already allowed: no sheet, the distance is there', async () => {
    browser('granted')
    allows()
    const { container } = await page()
    await waitFor(() => expect(container.querySelector('[data-distance]')).not.toBeNull())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('already refused: no sheet by itself; the quiet way goes to the areas', async () => {
    browser('denied')
    await page()
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Location.turnOn' }))
    // It opens a moment before React has drawn the step it opens on.
    const opened = await sheet()
    await waitFor(() => expect(opened).toHaveAccessibleName('Location.area.title'))
    expect(screen.getByText('Location.area.denied')).toBeInTheDocument()
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  test('a browser that cannot tell: our sheet, and still no prompt without a press', async () => {
    browser(null)
    await page()
    await sheet()
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })
})

test.each([
  [1, 'denied'],
  [2, 'unavailable'],
])('refused with code %i: an area by hand, kept on this device and named', async (code, why) => {
  browser('prompt')
  refuses(code)
  const { container, unmount } = await page()
  const dialog = await sheet()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Location.allow' }))
  expect(await screen.findByText(`Location.area.${why}`)).toBeInTheDocument()
  await userEvent.selectOptions(await screen.findByLabelText('Location.area.ward'), 'Ward')
  await userEvent.click(screen.getByRole('button', { name: 'Location.area.use' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(container.querySelector('[data-distance]')).toHaveTextContent('Match.distanceFrom')
  expect(screen.getByText('Location.from')).toBeInTheDocument()
  // The list was asked for as a whole: the pick is in no request.
  expect(vi.mocked(fetch).mock.calls).toEqual([['/api/games/areas?locale=en']])
  unmount()
  const again = await page()
  await waitFor(() =>
    expect(again.container.querySelector('[data-distance]')).toHaveTextContent('distanceFrom'),
  )
})

test('areas: the big cities first with their own centre, then their wards by name', () => {
  const ward = (provinceId: string, name: string) => ({
    provinceId,
    name,
    location: { lat: 10.12345, lng: 106.98765 },
  })
  const groups = groupAreas(
    [ward('ho-chi-minh-city', 'B'), ward('ho-chi-minh-city', 'A'), ward('elsewhere', 'C')],
    (id) => id,
    'en',
  )
  const city = groups.find((g) => g.id === 'ho-chi-minh-city')
  expect(city?.areas.map((a) => a.name)).toEqual(['ho-chi-minh-city', 'A', 'B'])
  expect(city?.areas[1]).toEqual({ name: 'A', lat: 10.123, lng: 106.988 })
  expect(groups.at(-1)).toMatchObject({ id: 'elsewhere', areas: [{ name: 'C' }] })
})
