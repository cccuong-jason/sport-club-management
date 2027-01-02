import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  ballPicture,
  CITY,
  cityPicture,
  closePicture,
  courtPicture,
  PANELS,
  playerPicture,
  ROOM_SHADE,
  roomPicture,
  shirtPicture,
  shirtShade,
  TALL,
  turnSheet,
} from '@/components/landing/art'
import * as story from '@/components/landing/story-art'
import {
  KINDS,
  makeBall,
  stepBalls,
  wordsFor,
  type Space,
} from '@/components/landing/effects/balls'
import { STRIPS, stripFile, type StripId } from '@/components/landing/effects/handoff-art'
import { turned } from '@/components/landing/effects/turning'
import type { CourtId } from '@/lib/courts'
import { FINDER_SPORTS } from '@/lib/finder'

const space: Space = {
  floor: 886,
  unit: 240,
  left: 0,
  right: 1700,
  words: { left: 60, right: 420, top: 450, bottom: 560 },
}
const run = (balls: ReturnType<typeof makeBall>[], seconds: number, each?: () => void) => {
  for (let t = 0; t < seconds; t += 1 / 120) {
    stepBalls(balls, space, 1 / 120, null, () => {})
    each?.()
  }
}
/** Every picture of the later sections, with its small one, and those the stylesheets name. */
const arts: story.Art[] = [
  story.TEAM,
  story.YOU.m,
  story.YOU.w,
  story.ON_CARD.m,
  story.ON_CARD.w,
  story.WAITING_SHIRT,
  ...story.MATES,
  ...['pace', 'passing', 'finishing', 'dribbling', 'defending', 'stamina'].map(story.skillArt),
  ...PANELS.map(({ sport }) => story.placeArt(sport)),
  ...Object.values(story.KIT),
  ...story.LAST,
  ...Object.values(story.PHOTOS),
  ...(['find', 'create', 'calendar', 'team', 'home', 'when', 'card', 'map'] as const).flatMap((f) =>
    ['vi', 'en'].map((l) => story.screenArt(f, l)),
  ),
]
const storyFiles = [
  ...new Set([
    ...(Object.keys(STRIPS) as StripId[]).map(stripFile),
    ...arts.flatMap((a) => [a.src, ...(a.srcSet?.split(', ').map((s) => s.split(' ')[0]!) ?? [])]),
    ...(['wide', 'tall'] as const).flatMap((f) => [story.pitchPicture(f), story.nightPicture(f)]),
    ...['brush-edge', 'sideline-far', 'sideline-pitch', 'sideline-bench', 'gym'].map(
      (n) => `/landing/${n}.v1.webp`,
    ),
    ...['far', 'team', 'last'].flatMap((n) => [
      `/landing/crowd-${n}.v1.webp`,
      `/landing/crowd-${n}-small.v1.webp`,
    ]),
    ...['pitch', 'blue', 'sun', 'tomato', 'teal', 'sand', 'shade'].map(
      (n) => `/landing/edge-${n}.v1.webp`,
    ),
  ]),
]
const overWords = (b: { x: number; y: number; r: number }) => {
  const w = space.words!
  const x = Math.max(w.left, Math.min(b.x, w.right))
  const y = Math.max(w.top, Math.min(b.y, w.bottom))
  return Math.hypot(b.x - x, b.y - y) < b.r - 0.5
}

describe('the balls of the changing room', () => {
  test.each(FINDER_SPORTS)('a thrown %s comes to rest on the bench, inside the room', (sport) => {
    const ball = makeBall(sport, space.unit, { x: 900, y: 100, vx: 2400, vy: 300 })
    run([ball], 20)
    expect(ball.y).toBeCloseTo(space.floor - ball.low, 0)
    expect(Math.abs(ball.vx)).toBeLessThan(5)
    expect(ball.x).toBeGreaterThanOrEqual(space.left + ball.r - 1)
    expect(ball.x).toBeLessThanOrEqual(space.right - ball.r + 1)
  })
  test.each(FINDER_SPORTS)('a %s never covers the small lead text, from any side', (sport) => {
    for (const [x, y, vx, vy] of [
      [1200, 500, -2800, 0],
      [240, 0, 0, 900],
      [700, 880, -2000, -2200],
      [240, 500, 0, 0],
    ] as const) {
      const ball = makeBall(sport, space.unit, { x, y, vx, vy })
      let over = 0
      // The first step takes it out when it began inside.
      run([ball], 1 / 60)
      run([ball], 6, () => void (over += overWords(ball) ? 1 : 0))
      expect(over, `${x},${y}`).toBe(0)
    }
  })
  test('where a ball does not fit under the words they stand on the bench', () => {
    const low = { ...space, words: { ...space.words!, bottom: 860 } }
    expect(wordsFor(makeBall('football', 240, { x: 0, y: 0 }), low)!.bottom).toBe(Infinity)
    expect(wordsFor(makeBall('tennis', 240, { x: 0, y: 0 }), space)!.bottom).toBe(560)
  })
  test('two balls do not stay inside each other', () => {
    const balls = [900, 930].map((x) => makeBall('football', space.unit, { x, y: 400 }))
    run(balls, 8)
    const [a, b] = balls as [(typeof balls)[0], (typeof balls)[0]]
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan((a.r + b.r) * 0.9)
  })
  test('every sport has its own weight', () => {
    expect(Object.keys(KINDS).sort()).toEqual([...FINDER_SPORTS].sort())
  })
  test('a turn has sixteen pictures and never more than half a step between two', () => {
    for (let a = -10; a < 10; a += 0.07) {
      const { position, rest } = turned(a, 100)
      expect(position).toMatch(/^-?[0123]00px -?[0123]00px$|^-?0px|0px$/)
      expect(Math.abs(rest)).toBeLessThanOrEqual(Math.PI / 16 + 1e-9)
    }
  })
})

describe('the files of the landing', () => {
  const root = join(__dirname, '../public')
  const named = [
    ...FINDER_SPORTS.flatMap((s) => [
      ballPicture(s),
      closePicture(s),
      turnSheet(s, false),
      turnSheet(s, true),
    ]),
    ...PANELS.flatMap(({ sport }) =>
      (['m', 'w'] as const).flatMap((who) => [
        playerPicture(sport, who, false),
        playerPicture(sport, who, true),
      ]),
    ),
    ...(['wide', 'tall'] as const).flatMap((form) => [
      roomPicture(form),
      cityPicture(form),
      ...Object.keys(CITY[form].courts).map((id) => courtPicture(form, id as CourtId)),
      ...[0, 1, 2].flatMap((i) => [shirtPicture(form, i), shirtShade(form, i)]),
    ]),
    ROOM_SHADE,
    '/landing/shade-badminton.v1.webp',
    '/landing/shade-table-tennis.v1.webp',
    '/landing/city-veil.v1.webp',
    '/landing/brush-wipe.v1.webp',
    '/landing/brush-clean.v1.webp',
    ...storyFiles,
  ]
  test('each one that is named is there, and nothing else is', () => {
    for (const f of named) expect(existsSync(join(root, f)), f).toBe(true)
    expect(readdirSync(join(root, 'landing')).sort()).toEqual(
      named.map((f) => f.split('/').at(-1)).sort(),
    )
  })
  test('a picture of the story is as large as its room on the page', async () => {
    const { default: sharp } = await import('sharp')
    for (const a of arts) {
      const { width, height } = await sharp(join(root, a.src)).metadata()
      expect([width, height], a.src).toEqual([a.width, a.height])
    }
  })
  test('the first screen of a phone is light', () => {
    const first = [
      roomPicture('tall'),
      ROOM_SHADE,
      ...[0, 1, 2].flatMap((i) => [shirtPicture('tall', i), shirtShade('tall', i)]),
    ]
    const bytes = first.reduce((sum, f) => sum + statSync(join(root, f)).size, 0)
    expect(bytes).toBeLessThan(120_000)
  })
  test('the stylesheets change pictures at the same width as the page', () => {
    for (const f of ['room', 'city'])
      expect(readFileSync(join(__dirname, `../src/styles/landing/${f}.css`), 'utf8')).toContain(
        `@media ${TALL} {`,
      )
  })
})
