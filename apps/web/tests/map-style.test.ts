import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sheetStops } from '@/components/games-map/BottomSheet'
import { nearestSnap } from '@/components/games-map/SheetHandle'
import {
  buildMapStyle,
  keepImage,
  MAP_COLOR_TOKENS,
  MAP_HOSTS,
  type MapColors,
} from '@/lib/map-style'
import { tokenColor } from '@/lib/token-color'

const colors = Object.fromEntries(
  MAP_COLOR_TOKENS.map((t, i) => [t, tokenColor(`${i * 10} 20% 50%`)]),
) as MapColors

describe('map style', () => {
  test('token channels become hsl() colours', () => {
    expect(tokenColor('220 20% 95%')).toBe('hsl(220, 20%, 95%)')
    expect(tokenColor(' 220 20% 95% ', 0.5)).toBe('hsla(220, 20%, 95%, 0.5)')
    expect(tokenColor('')).toBe('transparent')
  })

  test('every map token exists in the light and the dark theme', () => {
    const css = readFileSync(join(__dirname, '../src/styles/tokens.css'), 'utf8')
    const dark = css.slice(css.indexOf('.dark'))
    const light = css.slice(0, css.indexOf('.dark'))
    for (const t of MAP_COLOR_TOKENS) {
      expect(light).toMatch(new RegExp(`--map-${t}:`))
      expect(dark).toMatch(new RegExp(`--map-${t}:`))
    }
  })

  test('uses OpenFreeMap only, never the OSM tile servers, and only token colours', () => {
    const style = buildMapStyle(colors, { locale: 'vi' })
    const json = JSON.stringify(style)
    expect(json).not.toContain('tile.openstreetmap.org')
    expect(json).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    const urls = [
      style.glyphs,
      ...Object.values(style.sources).map((s) => ('url' in s ? s.url : '')),
    ]
    for (const u of urls.filter(Boolean)) expect(MAP_HOSTS).toContain(new URL(u!).host)
    expect(JSON.stringify(style.sources)).toContain('OpenStreetMap')
  })

  test('labels follow the locale', () => {
    const en = JSON.stringify(buildMapStyle(colors, { locale: 'en' }))
    const vi = JSON.stringify(buildMapStyle(colors, { locale: 'vi' }))
    expect(en).toContain('name:en')
    expect(vi).not.toContain('name:en')
    expect(vi).toContain('name:vi')
    // A name that exists in another script only is left out, in both.
    for (const style of [en, vi]) expect(style).toContain('["has","name:nonlatin"],""')
  })
})

describe('the room of the markers', () => {
  test('it is the last layer, so it wins over every name, and it draws nothing', () => {
    const style = buildMapStyle(colors, {
      locale: 'vi',
      keep: [{ at: [106.7, 10.78], image: keepImage([88, 115]).id }],
    })
    expect(style.layers.at(-1)).toMatchObject({ id: 'keep', type: 'symbol' })
    expect(JSON.stringify(style.sources['keep'])).toContain('keep-88x115')
    const { data } = keepImage([88, 115])
    expect(data.data).toHaveLength(88 * 115 * 4)
    expect(data.data.every((v) => v === 0)).toBe(true)
  })
  test('without markers there is no such layer', () => {
    expect(buildMapStyle(colors, { locale: 'vi', keep: [] }).sources['keep']).toBeUndefined()
  })
})

describe('what is drawn over the map (ADR 0067)', () => {
  const ring: [number, number][] = [
    [106.6, 10.7],
    [106.7, 10.7],
    [106.7, 10.8],
    [106.6, 10.7],
  ]
  const ids = (o: Parameters<typeof buildMapStyle>[1]) =>
    buildMapStyle(colors, o).layers.map((l) => l.id)
  const plain = ids({ locale: 'vi' })

  test('an area dims the rest: a veil over the world with the area cut out of it', () => {
    const style = buildMapStyle(colors, {
      locale: 'vi',
      area: { polygons: [[ring]], around: [[ring[0]!, ring[1]!]] },
    })
    const veil = style.sources['area-veil'] as unknown as {
      data: { geometry: { coordinates: number[][][][] } }
    }
    const [world, ...holes] = veil.data.geometry.coordinates
    expect(world).toHaveLength(2)
    expect(world![1]).toEqual(ring)
    expect(holes).toEqual([])
    expect(JSON.stringify(style.layers)).toContain(colors.veil)
    expect(JSON.stringify(style.layers)).toContain(colors.area)
    expect(style.layers.length).toBeGreaterThan(plain.length)
  })

  test('a way is a line on a wider casing; nothing chosen draws nothing', () => {
    const style = buildMapStyle(colors, { locale: 'vi', line: [ring[0]!, ring[1]!] })
    const added = style.layers.filter((l) => l.type === 'line' && !plain.includes(l.id))
    const widths = added.map((l) => (l.paint as { 'line-width': number })['line-width'])
    expect(widths).toHaveLength(2)
    expect(widths[0]).toBeGreaterThan(widths[1]!)
    expect(ids({ locale: 'vi', area: null, line: null })).toEqual(plain)
  })

  test('neighbourhood labels stay off the map: they are not units anybody searches by', () => {
    expect(JSON.stringify(buildMapStyle(colors, { locale: 'vi' }))).toContain('Khu ph\u1ed1')
  })
})

describe('bottom sheet stops', () => {
  const stops = sheetStops(800)

  test('low shows the header, half the days and a game, full leaves the search in view', () => {
    expect(stops).toEqual({ low: 80, half: 222, full: 724 })
  })

  test('a higher header moves the low and half stops', () => {
    expect(sheetStops(800, 160)).toEqual({ low: 192, half: 334, full: 724 })
  })

  test('an opened place takes more of a tall screen, and never more than the full sheet', () => {
    expect(sheetStops(800, 48, 0.62).half).toBe(496)
    const small = sheetStops(300, 160, 0.62)
    expect(small.half).toBe(small.full)
  })

  test("the stops grow with the reader's text", () => {
    expect(sheetStops(800, 48, 0, 24)).toEqual({ low: 120, half: 333, full: 724 })
  })

  test('a slow drag lands on the nearest stop', () => {
    expect(nearestSnap(120, stops)).toBe('low')
    expect(nearestSnap(300, stops)).toBe('half')
    expect(nearestSnap(600, stops)).toBe('full')
  })

  test('a flick goes one stop in its direction', () => {
    expect(nearestSnap(100, stops, -1)).toBe('half')
    expect(nearestSnap(300, stops, -1)).toBe('full')
    expect(nearestSnap(600, stops, 1)).toBe('half')
    expect(nearestSnap(200, stops, 1)).toBe('low')
  })
})
