import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { frameOf, trailPath } from '@/components/brand/figure'
import { figureMarkup } from '@/components/brand/figure-markup'
import { kitOf, lookOf } from '@/components/brand/look'
import { Logo } from '@/components/brand/Logo'
import { actionOf, lookPose, restPose, runPose, stillPose, tipOf } from '@/components/brand/moves'
import { Player } from '@/components/brand/Player'
import { POSES, blend } from '@/components/brand/pose'

const SPORTS = [
  'football',
  'futsal',
  'volleyball',
  'basketball',
  'badminton',
  'pickleball',
  'tennis',
  'table_tennis',
]
/** Every y of a set of outlines, on the ground's scale. */
const feet = (pose: Parameters<typeof frameOf>[0]) => {
  const { d, at } = frameOf(pose)
  const lift = Number(/translate\(0 ([-\d.]+)\)/.exec(at.body!)![1])
  const ys = [d.nSole!, d.fSole!].flatMap((p) =>
    [...p.matchAll(/ (-?[\d.]+)/g)].map((m) => Number(m[1]) + lift),
  )
  return Math.max(...ys)
}

test('the lower boot stands on the ground, or as high above it as the pose jumps', () => {
  for (const [name, pose] of Object.entries(POSES))
    expect(Math.abs(feet(pose) + pose.h), name).toBeLessThan(10)
})

test.each(SPORTS)('%s: one whole action, drawn at every moment, never jumping', (sport) => {
  const a = actionOf(sport)!
  expect(a.poster).toBeLessThan(a.impact)
  expect(a.impact).toBeLessThan(a.seconds)
  let before = a.pose(0)
  for (let c = 0; c <= a.seconds; c += 1 / 60) {
    const pose = a.pose(c)
    const f = frameOf(pose, c)
    expect(JSON.stringify([f, a.ballAt(c, f)])).not.toMatch(/NaN|null/)
    // The fastest swing turns an arm by 180 degrees in 0.14 s.
    for (const j of ['lean', 'sn', 'sf', 'tn', 'tf'] as const)
      expect(Math.abs(pose[j] - before[j]), `${j} at ${c.toFixed(2)}`).toBeLessThan(45)
    before = pose
  }
  expect(a.pose(a.seconds)).toEqual(POSES.stand)
})

test('the ball is met by the boot, the hand or the racket, and leaves from there', () => {
  for (const sport of SPORTS) {
    const a = actionOf(sport)!
    const at = (c: number) => a.ballAt(c, frameOf(a.pose(c))).at
    const [x0, y0] = at(a.impact - 0.001)
    const [x1, y1] = at(a.impact + 0.001)
    expect(Math.hypot(x1 - x0, y1 - y0), sport).toBeLessThan(3)
    const [tx, ty] = tipOf(a, frameOf(a.pose(a.impact)))
    expect(Math.hypot(x1 - tx, y1 - ty), `${sport} tip`).toBeLessThan(24)
  }
})

test('a sport without an action looks around; the quiet states are whole poses', () => {
  expect(actionOf('chess')).toBeNull()
  expect(actionOf(null)).toBeNull()
  expect(stillPose('play', 'chess')).toEqual(POSES.look)
  for (const pose of [restPose, lookPose, runPose])
    for (let t = 0; t < 8; t += 0.1)
      expect(Object.values(pose(t)).every(Number.isFinite)).toBe(true)
})

test('blending ends on both poses; a trail needs three points', () => {
  expect(blend(POSES.wind, POSES.hit, 0)).toEqual(POSES.wind)
  expect(blend(POSES.wind, POSES.hit, 1)).toEqual(POSES.hit)
  expect(
    trailPath(
      [
        [0, 0],
        [1, 1],
      ],
      20,
    ),
  ).toBe('')
  expect(
    trailPath(
      [
        [0, 0],
        [10, 0],
        [20, 0],
      ],
      20,
    ),
  ).toMatch(/^M.*Z$/)
})

test('the same drawing with and without somebody in it, so joining redraws nothing', () => {
  const { container } = render(
    <>
      <Player sport="football" />
      <Player sport="football" worn />
    </>,
  )
  const [empty, worn] = [...container.querySelectorAll('svg')]
  expect(empty!.innerHTML).toBe(worn!.innerHTML)
  expect([empty!.dataset.wear, worn!.dataset.wear]).toEqual(['0', '1'])
  expect(empty!.closest('[aria-hidden=true]')).not.toBeNull()
})

test('every part the frame names is in the drawing, and every class has a style', () => {
  const css = readFileSync('src/styles/player.css', 'utf8')
  for (const sport of SPORTS) {
    const html = figureMarkup({ move: 'play', sport, tail: true, number: 10 })
    const f = frameOf(stillPose('play', sport))
    const names = [...Object.keys(f.d), ...Object.keys(f.at)].filter(
      (n) => n !== 'shadow' && (n !== 'prop' || actionOf(sport)!.prop),
    )
    for (const n of names) expect(html, `${sport} ${n}`).toContain(`data-p="${n}"`)
    for (const [, list] of html.matchAll(/class="([^"]+)"/g))
      for (const c of list!.split(' ').filter((c) => c.length > 1))
        expect(css, c).toMatch(new RegExp(`\\.${c}\\b`))
  }
})

test('people in a line differ, always the same way; every kit has its colours', () => {
  const line = [0, 1, 2, 3].map(lookOf)
  expect(new Set(line.map((l) => l.skin)).size).toBe(4)
  expect(new Set(line.map((l) => l.tail)).size).toBe(2)
  expect(lookOf(3)).toEqual(lookOf(3))
  const css = readFileSync('src/styles/player.css', 'utf8')
  for (const sport of [...SPORTS, null]) expect(css).toContain(`[data-kit='${kitOf(sport)}']`)
})

test('the logo says the name', () => {
  render(<Logo name="The brand" />)
  const logo = screen.getByRole('img', { name: 'The brand' })
  // Eight letters, and nothing of it leans (ADR 0094).
  expect(logo.querySelectorAll('.logo-letters > :not(.logo-roof, .logo-hook)')).toHaveLength(8)
  expect(logo.outerHTML).not.toMatch(/skew|rotate|matrix/)
})
