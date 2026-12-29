import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { playAt, PLAYS } from '@/components/art/rally'
import {
  lasts,
  mayMove,
  OPENS,
  step,
  still,
  type Beat,
  type Stops,
} from '@/components/art/rally/clock'
import { look } from '@/components/art/rally/flight'
import { BALL_R, DRIFT, HOLD, reachOf, type Shape } from '@/components/art/rally/play'
import { RallyMotion } from '@/components/art/rally/RallyMotion'
import { slotMarkup } from '@/components/art/rally/slot'
import { THINKS, watchTyping } from '@/components/art/rally/typing'
import { ART_KEYS } from '@/lib/sport-art'
import { cutOf, people, shapesOf, stripOf, viewOf } from './rally-view'

const start = vi.hoisted(() => vi.fn())
vi.mock('@/components/art/rally/stage', () => ({ start }))

const GO: Stops = { paused: false, typing: false, unseen: false, reduced: false }
const FRAME = 1 / 60
/** The least of a strip's height that somebody takes when the ball is hit; a low strip has little
 * left under the logo. */
const least = (h: number) => (h < 240 ? 0.5 : 0.6)
/** A desktop's plays and a phone's keep the same rules. */
const SHAPES: readonly Shape[] = ['panel', 'strip']
const playsOf = (shape: Shape) => Array.from({ length: PLAYS }, (_, i) => playAt(i, shape))
const runner = (shape: Shape) => (from: Beat, seconds: number, stops: Stops) => {
  let b = from
  for (let t = 0; t < seconds; t += FRAME) b = step(b, FRAME, stops, (turn) => playAt(turn, shape))
  return b
}

describe.each(SHAPES)('the order of the rally, %s', (shape) => {
  const plays = playsOf(shape)

  it('has every sport of the app once', () => {
    expect(plays.map((p) => p.sport.replace('_', '-')).sort()).toEqual([...ART_KEYS].sort())
  })

  it('goes on for ever, one sport after the other', () => {
    let b = still(PLAYS - 1, playAt(PLAYS - 1, shape))
    const seen: string[] = []
    for (let t = 0; t < 40; t += FRAME) {
      b = step(b, FRAME, GO, (turn) => playAt(turn, shape))
      const { sport } = playAt(b.turn, shape)
      if (seen.at(-1) !== sport) seen.push(sport)
    }
    const order = plays.map((p) => p.sport)
    expect(seen.slice(0, PLAYS + 2)).toEqual([order.at(-1), ...order, order[0]])
  })

  it('sends the ball to and fro, and no court has the colour of the one before', () => {
    plays.forEach((p, i) => {
      const next = playAt(i + 1, shape)
      expect(next.goes).toBe(-p.goes)
      expect([next.wall, next.floor]).not.toEqual([p.wall, p.floor])
      expect(next.wall).not.toBe(p.wall)
    })
  })

  it('is the same round in both shapes', () => {
    const round = (s: Shape) => playsOf(s).map((p) => [p.sport, p.wall, p.floor, p.goes])
    expect(round('strip')).toEqual(round('panel'))
  })

  it('gives every sport other people', () => {
    const who = plays.flatMap((p) => p.layers.flatMap((l) => (l.c ? [l.c] : [])))
    expect(new Set(who).size).toBe(who.length)
  })
})

describe.each(SHAPES)('when it stands still, %s', (shape) => {
  const run = runner(shape)
  const play = (turn: number) => playAt(turn, shape)

  it('moves only when nothing speaks against it', () => {
    expect(mayMove(GO)).toBe(true)
    for (const k of Object.keys(GO)) expect(mayMove({ ...GO, [k]: true })).toBe(false)
  })

  it.each(['paused', 'typing'] as const)('%s: rests in a moment, and stays there', (why) => {
    for (let at = 0; at < 3; at += 0.17) {
      const before = run(still(0, play(0)), at + 0.5, GO)
      const rest = run(before, 1.2, { ...GO, [why]: true })
      expect(rest.rate).toBe(0)
      expect(rest.turn).toBe(before.turn)
      // Never with two courts half open.
      expect(rest.c).toBeGreaterThanOrEqual(play(rest.turn).arrive * OPENS[1])
      expect(run(rest, 5, { ...GO, [why]: true })).toEqual(rest)
      expect(run(rest, 1, GO)).not.toEqual(rest)
    }
  })

  it('hidden, time stops where it is', () => {
    const before = run(still(0, play(0)), 0.4, GO)
    const after = run(before, 60, { ...GO, unseen: true })
    expect(after).toEqual({ ...before, rate: 0 })
  })

  it('with less motion it shows one finished moment', () => {
    const mid = run(still(0, play(0)), 0.4, GO)
    expect(run(mid, 1, { ...GO, reduced: true })).toEqual(still(mid.turn, play(mid.turn)))
  })

  it('typing ends with the field, or some time after the last key', () => {
    vi.useFakeTimers()
    const area = document.createElement('main')
    area.innerHTML = '<input>'
    document.body.append(area)
    const input = area.querySelector('input')!
    const tell = vi.fn()
    const stop = watchTyping(area, tell)
    const type = () => input.dispatchEvent(new Event('input', { bubbles: true }))
    type()
    type()
    expect(tell.mock.calls).toEqual([[true]])
    vi.advanceTimersByTime(THINKS - 1)
    type()
    vi.advanceTimersByTime(THINKS - 1)
    expect(tell).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(tell).toHaveBeenLastCalledWith(false)
    type()
    input.dispatchEvent(new Event('focusout', { bubbles: true }))
    expect(tell.mock.calls).toEqual([[true], [false], [true], [false]])
    stop()
    type()
    expect(tell).toHaveBeenCalledTimes(4)
    area.remove()
    vi.useRealTimers()
  })
})

describe.each(SHAPES)('the pictures, %s', (shape) => {
  const plays = playsOf(shape)

  it.each(plays.map((p) => [p.sport, p] as const))('%s keeps its shapes', (_, p) => {
    const shapes = (c: number) =>
      p.layers.flatMap((l) => l.draw(c, c).parts).map((s) => `${s.c}${s.g ?? ''}`)
    const first = shapes(p.contact)
    for (let c = 0; c < lasts(p) + 1.2; c += 0.1) {
      expect(shapes(c)).toEqual(first)
      expect(slotMarkup(p, Math.min(c, p.contact))).not.toMatch(/NaN|undefined|Infinity/)
    }
  })

  it.each(plays.map((p) => [p.sport, p] as const))('%s holds the moment of the hit', (_, p) => {
    // Whoever strikes, down to the shoes; only cloth and hair may still swing.
    const bodies = (c: number) =>
      p.layers
        .filter((l) => l.c)
        .map((l) =>
          JSON.stringify(l.draw(c, c).parts.filter((x) => /a-(shoe|skin)/.test(x.c ?? ''))),
        )
    const [hit, after] = [bodies(p.contact), bodies(p.contact + HOLD * 0.9)]
    expect(hit.some((who, k) => who === after[k])).toBe(true)
  })
})

/** [the banner, on what screen]: every phone of the list, one on its side, tablets, desktops. */
const SCREENS = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 664],
  [390, 844],
  [430, 932],
  [768, 1024],
  [844, 390],
] as const
const STRIPS = SCREENS.map(([w, h]) => [`a strip at ${w} by ${h}`, 'strip', stripOf(w, h)] as const)
const PANELS = (
  [
    [532, 768],
    [614, 820],
    [666, 720],
    [710, 768],
    [749, 900],
    [998, 1080],
    [1331, 1440],
  ] as const
).map(([w, h]) => [`a panel of ${w} by ${h}`, 'panel', { w, h, logo: [236, 62] as const }] as const)

describe.each([...STRIPS, ...PANELS])('the ball in %s', (_, shape, box) => {
  const plays = playsOf(shape)
  const { w, h, logo } = box
  const corner = 'button' in box ? box.button : undefined

  it('comes near in the picture, and never jumps', () => {
    plays.forEach((a, i) => {
      const b = playAt(i + 1, shape)
      const [va, vb] = [viewOf(a, box), viewOf(b, box)]
      const at = (c: number) => look(a, va, b, vb, box, c)
      let largest = at(0).ball
      let before = at(0)
      for (let c = 0.01; c < lasts(b); c += 0.01) {
        const now = at(c)
        expect(
          Math.hypot(now.ball.x - before.ball.x, now.ball.y - before.ball.y),
          `${b.sport} at ${c.toFixed(2)}`,
        ).toBeLessThan(0.09 * Math.max(w, h))
        // The edge goes one way.
        if (now.edge !== null && before.edge !== null)
          expect((now.edge - before.edge) * a.goes).toBeGreaterThanOrEqual(-0.01)
        if (now.ball.k > largest.k) largest = now.ball
        before = now
      }
      const r = largest.k * BALL_R
      expect(r * 2).toBeGreaterThan(0.45 * Math.min(h, w * 0.8))
      expect(largest.x - r * 0.6).toBeGreaterThan(0)
      expect(largest.x + r * 0.6).toBeLessThan(w)
      expect(largest.y - r * 0.6).toBeGreaterThan(0)
      expect(largest.y + r * 0.6).toBeLessThan(h)
    })
  })

  it('is never over the logo or the button', () => {
    plays.forEach((a, i) => {
      const b = playAt(i + 1, shape)
      const [va, vb] = [viewOf(a, box), viewOf(b, box)]
      for (let c = 0; c < lasts(b); c += 0.01) {
        const { ball } = look(a, va, b, vb, box, c)
        const reach =
          ball.k * (c < b.arrive ? Math.max(reachOf(a.ball), reachOf(b.ball)) : reachOf(b.ball))
        const gap = Math.hypot(Math.max(0, ball.x - logo![0]), Math.max(0, ball.y - logo![1]))
        expect(gap, `${b.sport} at ${c.toFixed(2)}`).toBeGreaterThanOrEqual(reach)
        if (!corner) continue
        const other = Math.hypot(Math.max(0, corner[0] - ball.x), Math.max(0, ball.y - corner[1]))
        expect(other, `${b.sport} at ${c.toFixed(2)}`).toBeGreaterThanOrEqual(reach)
      }
    })
  })
})

describe('the people of the strip', () => {
  const plays = playsOf('strip')

  // The outlines are the same at every size: worked out once, then put on every screen.
  it.each(plays.map((p, i) => [p.sport, i] as const))(
    '%s: whole at every moment at every size, and clear of the logo and the button',
    (_, i) => {
      const p = plays[i]!
      const from = playAt(i + PLAYS - 1, 'strip').goes
      /** Until the next court has covered them. */
      const seen = lasts(p) + playAt(i + 1, 'strip').arrive * OPENS[1]
      const screens = STRIPS.map(([name, , box]) => ({ name, box, v: viewOf(p, box) }))
      for (let c = 0; c < seen; c += 0.005) {
        const drift = -from * DRIFT.strip * Math.max(0, 1 - c / p.arrive) ** 2
        for (const who of people(p))
          for (const part of shapesOf(who, c))
            for (const { name, box, v } of screens) {
              const { w, h, logo, button } = box
              for (const [x0, y0] of part.points) {
                const [x, y] = [v.x + (x0 + drift) * v.u, v.y + y0 * v.u]
                const whole = x >= 0 && x <= w && y >= 0 && y <= h - (cutOf(w) * x) / w
                const clear = (x > logo![0] || y > logo![1]) && (x < button![0] || y > button![1])
                if (!whole || !clear)
                  expect.fail(
                    `${name}, at ${c.toFixed(3)}: ${who.c} ${part.c} at ${x.toFixed(0)}, ${y.toFixed(0)}`,
                  )
              }
            }
      }
    },
    20_000,
  )
})

describe.each(STRIPS)('the people in %s', (_, shape, box) => {
  const plays = playsOf(shape)
  const { w, h } = box

  it('are large, and stand on ground that is seen', () => {
    for (const p of plays) {
      const v = viewOf(p, box)
      const tallest = Math.max(
        ...people(p).map((who) => {
          const ys = shapesOf(who, p.contact).flatMap((s) => s.points.map(([, y]) => y))
          return (Math.max(...ys) - Math.min(...ys)) * v.u
        }),
      )
      expect(tallest / h, p.sport).toBeGreaterThan(least(h))
      expect(h - cutOf(w) - v.y, p.sport).toBeGreaterThanOrEqual(6 * v.u)
    }
  })
})

describe('the button', () => {
  const set = vi.fn()
  const quiet = (matches: boolean) =>
    vi.mocked(window.matchMedia).mockImplementation(
      (media: string) =>
        ({
          matches: matches && media.includes('reduced-motion'),
          media,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    )
  const RealObserver = globalThis.IntersectionObserver
  beforeEach(() => {
    start.mockReset().mockReturnValue({ set, stop: vi.fn() })
    set.mockReset()
    globalThis.IntersectionObserver = class {
      constructor(private seen: IntersectionObserverCallback) {}
      observe() {
        this.seen([{ isIntersecting: true } as IntersectionObserverEntry], this as never)
      }
      disconnect() {}
    } as never
    vi.stubGlobal('requestIdleCallback', (f: () => void) => setTimeout(f, 0))
  })
  afterEach(() => {
    cleanup()
    quiet(false)
    globalThis.IntersectionObserver = RealObserver
    vi.unstubAllGlobals()
  })
  const banner = () =>
    render(
      <div className="auth-screen">
        <div className="rally" />
        <RallyMotion first={3} />
        <input />
      </div>,
    )

  it('comes with the motion, stops it and starts it again', async () => {
    quiet(false)
    banner()
    const pause = await screen.findByRole('button', { name: 'Auth.pauseBanner' })
    expect(start).toHaveBeenCalledWith(expect.any(HTMLElement), 3)
    fireEvent.click(pause)
    expect(set).toHaveBeenLastCalledWith({ paused: true })
    fireEvent.click(screen.getByRole('button', { name: 'Auth.playBanner' }))
    expect(set).toHaveBeenLastCalledWith({ paused: false })
    expect(screen.getByRole('button', { name: 'Auth.pauseBanner' })).toBeInTheDocument()
  })

  it('typing in the form stops the banner', async () => {
    quiet(false)
    banner()
    await screen.findByRole('button')
    fireEvent.input(screen.getByRole('textbox'), { target: { value: 'a' } })
    await waitFor(() => expect(set).toHaveBeenLastCalledWith({ typing: true }))
  })

  it('is not there under reduced motion, and nothing is loaded', async () => {
    quiet(true)
    banner()
    await act(() => new Promise((r) => setTimeout(r, 30)))
    expect(screen.queryByRole('button')).toBeNull()
    expect(start).not.toHaveBeenCalled()
  })
})

it('the engine stays out of the first load: only the motion asks for it', () => {
  const src = readFileSync(join(__dirname, '../src/components/art/rally/RallyMotion.tsx'), 'utf8')
  expect(src).toContain("await import('./stage')")
  expect(src).not.toMatch(/^import (?!type).*'\.\/(stage|index|slot|flight)'/m)
})
