import { describe, expect, test } from 'vitest'
import { frameOf, near, placesOf } from '@/lib/home-map'

const centre = { lat: 10.78, lng: 106.7 }
const game = (id: string, lat: number, lng: number) => ({ id, at: { lat, lng } })

describe("Home's map", () => {
  test('games at one pitch share a place, soonest first', () => {
    const places = placesOf([
      game('a', 10.78001, 106.70001),
      game('b', 10.8, 106.7),
      game('c', 10.78, 106.7),
    ])
    expect(places.map((p) => p.games.map((g) => g.id))).toEqual([['a', 'c'], ['b']])
  })

  test('frames the near games and the player, not a game in another city', () => {
    const me = { lat: 10.77, lng: 106.69 }
    const frame = frameOf(centre, me, [game('ha-noi', 21.03, 105.85), game('here', 10.8, 106.72)])
    expect(frame).toEqual({ sw: me, ne: { lat: 10.8, lng: 106.72 } })
  })

  test('with nothing near: the soonest game; with no games: the centre', () => {
    const far = { lat: 21.03, lng: 105.85 }
    expect(frameOf(centre, centre, [game('x', far.lat, far.lng)])).toEqual({ sw: far, ne: far })
    expect(frameOf(centre, null, [])).toEqual({ sw: centre, ne: centre })
  })

  test('near is 10 km', () => {
    expect(near(centre, { lat: 10.86, lng: 106.7 })).toBe(true)
    expect(near(centre, { lat: 10.88, lng: 106.7 })).toBe(false)
  })
})
