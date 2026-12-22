import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PEEK_PX, visibleHeight } from '@/components/games-map/BottomSheet'
import { nearestSnap } from '@/components/games-map/SheetHandle'
import {
  buildMapStyle,
  MAP_COLOR_TOKENS,
  MAP_HOSTS,
  tokenColor,
  type MapColors,
} from '@/lib/map-style'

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
  })
})

describe('bottom sheet stops', () => {
  const h = 800

  test('peek, half and full heights', () => {
    expect(visibleHeight('peek', h)).toBe(PEEK_PX)
    expect(visibleHeight('half', h)).toBe(400)
    expect(visibleHeight('full', h)).toBe(728)
  })

  test('a slow drag lands on the nearest stop', () => {
    expect(nearestSnap(150, h)).toBe('peek')
    expect(nearestSnap(380, h)).toBe('half')
    expect(nearestSnap(700, h)).toBe('full')
  })

  test('a flick goes one stop in its direction', () => {
    expect(nearestSnap(200, h, -1)).toBe('half')
    expect(nearestSnap(450, h, -1)).toBe('full')
    expect(nearestSnap(600, h, 1)).toBe('half')
    expect(nearestSnap(300, h, 1)).toBe('peek')
  })
})
