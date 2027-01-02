import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { STRIPS, stripFile, type StripId } from '@/components/landing/effects/handoff-art'
import {
  along,
  COLOURS,
  DONE,
  drawHandoff,
  EACH,
  momentOf,
  PLAY,
  SPORTS,
  STILL,
  turnStarts,
  type Palette,
  type Scene,
} from '@/components/landing/effects/handoff-scene'
import { FINDER_SPORTS } from '@/lib/finder'

/* The section "handoff" (ADR 0084) at moments it is given: no clock runs here. */

const PUBLIC = join(__dirname, '..', 'public')

/** A canvas that only writes down what it is asked for. */
function paper(W: number, H: number, over: Partial<Scene> = {}) {
  const said: { text: string; x: number }[] = []
  const images: { of: unknown; h: number; y: number }[] = []
  const c = new Proxy({} as Record<string, unknown>, {
    get: (o, key: string) =>
      key in o
        ? o[key]
        : key === 'measureText'
          ? (s: string) => ({ width: s.length * 8 })
          : key === 'fillText'
            ? (text: string, x: number) => said.push({ text, x })
            : key === 'drawImage'
              ? (...a: unknown[]) =>
                  images.push({ of: a[0], h: Number(a[8] ?? a[4]), y: Number(a[6] ?? a[2]) })
              : () => undefined,
  }) as unknown as CanvasRenderingContext2D
  const strips = Object.fromEntries(Object.keys(STRIPS).map((id) => [id, id])) as never
  const scene: Scene = {
    c,
    W,
    H,
    title: { right: W * 0.38, bottom: 190 },
    lead: { right: W * 0.3, bottom: 250 },
    text: 1,
    calm: false,
    first: 0,
    way: 1,
    font: 'x',
    colours: Object.fromEntries(COLOURS.map((id) => [id, id])) as Palette,
    words: {
      jobs: ['j0', 'j1', 'j2', 'j3', 'j4'],
      results: ['r0', 'r1', 'r2', 'r3', 'r4'],
      tally: '{n} done',
      all: 'all done',
    },
    strips,
    balls: {},
    ...over,
  }
  const at = (t: number) => {
    said.length = images.length = 0
    drawHandoff(scene, t)
    return { said: said.map((s) => s.text), images: images.map((i) => i.of) }
  }
  return { at, images }
}

test('five jobs are carried, each gets its result, and the count follows', () => {
  const { at } = paper(1440, 900)
  expect(at(0).said).toEqual(['j0', 'j1', 'j2', 'j3', 'j4'])
  expect(at(0).images).toEqual(['hug'])
  let before = 0
  for (let t = 0; t < DONE; t += 0.05) {
    const { done } = momentOf(t)
    expect(done).toBeGreaterThanOrEqual(before)
    before = done
    const { said } = at(t)
    if (t > 2.2 && done < 5) expect(said).toContain(`${done} done`)
  }
  const still = at(STILL).said
  expect(still).toEqual(expect.arrayContaining(['r0', 'r1', 'r2', 'r3', 'r4', 'all done']))
  expect(still.filter((s) => s.startsWith('j'))).toEqual([])
})

test('nothing of the right side is drawn once it is gone', () => {
  const { at } = paper(1440, 900)
  expect(at(PLAY - 0.05)).toEqual({ said: [], images: ['free'] })
  expect(at(PLAY + 1)).toEqual({ said: [], images: ['football'] })
})

test('the eight sports are each played once a round, for ever', () => {
  const { at } = paper(390, 780)
  expect([...SPORTS.map((s) => s.id)].sort()).toEqual([...FINDER_SPORTS].sort())
  for (let turn = 0; turn < 20; turn++) {
    const t = turnStarts(turn) + EACH * 0.5
    const id = SPORTS[turn % SPORTS.length]!.id
    expect(momentOf(t).sport?.id).toBe(id)
    expect(at(t)).toEqual({ said: [], images: [id] })
  }
})

test('whoever comes back later sees the sports go on from another one', () => {
  const { at } = paper(390, 780, { first: 6 })
  for (const turn of [0, 1, 2, 9])
    expect(at(turnStarts(turn) + EACH * 0.5).images).toEqual([SPORTS[(6 + turn) % 8]!.id])
  expect(momentOf(turnStarts(2) + 1, 6).sport?.id).toBe(SPORTS[0]!.id)
})

test('the title changes its colour with the court, in the middle of the change', () => {
  const light = SPORTS.map((_, i) => momentOf(turnStarts(i) + 1).light)
  expect(light).toEqual([false, true, false, true, false, false, true, true])
  expect(momentOf(turnStarts(1) + 0.1).light).toBe(false)
  expect(momentOf(turnStarts(1) + 0.3).light).toBe(true)
})

test('the ball meets the hand, and goes on from there', () => {
  const path = [
    [0, 0, 0, 0],
    [0.5, 2, 1, 0.5],
    [1, 4, 0, 0],
  ] as const
  expect(along(path, 0.5)).toEqual([2, 1])
  expect(along(path, 0.25)[1]).toBeCloseTo(1)
  expect(along(path, 2)).toEqual([4, 0])
})

test.each([
  [360, 780],
  [820, 780],
  [1024, 768],
  [1440, 900],
  [1920, 920],
])('at %i px nobody who plays stands in the title', (W, H) => {
  const { at, images } = paper(W, H)
  for (let turn = 0; turn < 8; turn++) {
    at(turnStarts(turn) + EACH * 0.55)
    // The strip's box has a little air above the hand.
    expect(images[0]!.y, SPORTS[turn]!.id).toBeGreaterThan(190 - images[0]!.h * 0.2)
  }
})

test('the strips are there, as large as the code says, and light', async () => {
  const { default: sharp } = await import('sharp')
  for (const id of Object.keys(STRIPS) as StripId[]) {
    const { width, height } = await sharp(join(PUBLIC, stripFile(id))).metadata()
    const [n, w, h] = STRIPS[id]
    expect([width, height], id).toEqual([n * w, h])
  }
  const sizes = (Object.keys(STRIPS) as StripId[]).map((id) => {
    const file = join(PUBLIC, stripFile(id))
    expect(existsSync(file), id).toBe(true)
    return statSync(file).size
  })
  expect(sizes.reduce((a, b) => a + b)).toBeLessThan(420 * 1024)
})
