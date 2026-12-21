import { scrubDeep, scrubLocation } from '@/lib/url-privacy'

describe('scrubLocation', () => {
  test('drops the map box and keeps the other parameters', () => {
    expect(scrubLocation('https://x.test/vi/games?box=10.7,106.6,10.8,106.7&sport=futsal')).toBe(
      'https://x.test/vi/games?sport=futsal',
    )
    expect(scrubLocation('/vi/games?sport=futsal&box=10.7,106.6,10.8,106.7&day=2026-12-21')).toBe(
      '/vi/games?sport=futsal&day=2026-12-21',
    )
    expect(scrubLocation('/vi/games?sport=futsal&box=1,2,3,4')).toBe('/vi/games?sport=futsal')
  })

  test('drops lat and lng, and leaves an empty query out', () => {
    expect(scrubLocation('/api/games/places?q=go&lat=10.78&lng=106.7')).toBe(
      '/api/games/places?q=go',
    )
    expect(scrubLocation('/vi/games?box=1,2,3,4')).toBe('/vi/games')
    expect(scrubLocation('/vi/games?box=1,2,3,4#list')).toBe('/vi/games#list')
  })

  test('leaves look-alike parameters and plain text alone', () => {
    expect(scrubLocation('/x?inbox=3&latency=9')).toBe('/x?inbox=3&latency=9')
    expect(scrubLocation('no url here')).toBe('no url here')
  })
})

describe('scrubDeep', () => {
  test('scrubs nested strings in event payloads', () => {
    const event = {
      $current_url: 'https://x.test/vi/games?box=1,2,3,4&day=2026-12-22',
      nested: { list: ['/vi/games?lat=1&lng=2'], n: 3, ok: true, none: null },
    }
    expect(scrubDeep(event)).toEqual({
      $current_url: 'https://x.test/vi/games?day=2026-12-22',
      nested: { list: ['/vi/games'], n: 3, ok: true, none: null },
    })
  })

  test('leaves class instances and undefined as they are', () => {
    const d = new Date(0)
    expect(scrubDeep({ d }).d).toBe(d)
    expect(scrubDeep(undefined)).toBeUndefined()
  })
})
