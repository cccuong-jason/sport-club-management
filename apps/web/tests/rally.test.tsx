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
import { cameraAt, look, type View } from '@/components/art/rally/flight'
import { BALL_R, HOLD, reachOf, riseAt, type Play } from '@/components/art/rally/play'
import { RallyMotion } from '@/components/art/rally/RallyMotion'
import { slotMarkup } from '@/components/art/rally/slot'
import { THINKS, watchTyping } from '@/components/art/rally/typing'
import { ART_KEYS } from '@/lib/sport-art'

const start = vi.hoisted(() => vi.fn())
vi.mock('@/components/art/rally/stage', () => ({ start }))

const GO: Stops = { paused: false, typing: false, unseen: false, reduced: false }
const FRAME = 1 / 60
const plays = Array.from({ length: PLAYS }, (_, i) => playAt(i))
const run = (from: Beat, seconds: number, stops: Stops) => {
  let b = from
  for (let t = 0; t < seconds; t += FRAME) b = step(b, FRAME, stops, playAt)
  return b
}

describe('the order of the rally', () => {
  it('has every sport of the app once', () => {
    expect(plays.map((p) => p.sport.replace('_', '-')).sort()).toEqual([...ART_KEYS].sort())
  })

  it('goes on for ever, one sport after the other', () => {
    let b = still(PLAYS - 1, playAt(PLAYS - 1))
    const seen: string[] = []
    for (let t = 0; t < 40; t += FRAME) {
      b = step(b, FRAME, GO, playAt)
      const { sport } = playAt(b.turn)
      if (seen.at(-1) !== sport) seen.push(sport)
    }
    const order = plays.map((p) => p.sport)
    expect(seen.slice(0, PLAYS + 2)).toEqual([order.at(-1), ...order, order[0]])
  })

  it('sends the ball to and fro, and no court has the colour of the one before', () => {
    plays.forEach((p, i) => {
      const next = playAt(i + 1)
      expect(next.goes).toBe(-p.goes)
      expect([next.wall, next.floor]).not.toEqual([p.wall, p.floor])
      expect(next.wall).not.toBe(p.wall)
    })
  })

  it('gives every sport other people', () => {
    const who = plays.flatMap((p) => p.layers.flatMap((l) => (l.c ? [l.c] : [])))
    expect(new Set(who).size).toBe(who.length)
  })
})

describe('when it stands still', () => {
  it('moves only when nothing speaks against it', () => {
    expect(mayMove(GO)).toBe(true)
    for (const k of Object.keys(GO)) expect(mayMove({ ...GO, [k]: true })).toBe(false)
  })

  it.each(['paused', 'typing'] as const)('%s: rests in a moment, and stays there', (why) => {
    for (let at = 0; at < 3; at += 0.17) {
      const before = run(still(0, playAt(0)), at + 0.5, GO)
      const rest = run(before, 1.2, { ...GO, [why]: true })
      expect(rest.rate).toBe(0)
      expect(rest.turn).toBe(before.turn)
      // Never with two courts half open.
      expect(rest.c).toBeGreaterThanOrEqual(playAt(rest.turn).arrive * OPENS[1])
      expect(run(rest, 5, { ...GO, [why]: true })).toEqual(rest)
      expect(run(rest, 1, GO)).not.toEqual(rest)
    }
  })

  it('hidden, time stops where it is', () => {
    const before = run(still(0, playAt(0)), 0.4, GO)
    const after = run(before, 60, { ...GO, unseen: true })
    expect(after).toEqual({ ...before, rate: 0 })
  })

  it('with less motion it shows one finished moment', () => {
    const mid = run(still(0, playAt(0)), 0.4, GO)
    expect(run(mid, 1, { ...GO, reduced: true })).toEqual(still(mid.turn, playAt(mid.turn)))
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

describe('the pictures', () => {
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

  it.each([
    ['a phone', 390, 240],
    ['a narrow phone', 320, 240],
    ['a desktop', 749, 900],
  ])('on %s the ball comes near in the picture, and never jumps', (_, w, h) => {
    const box = { w, h }
    plays.forEach((a, i) => {
      const b = playAt(i + 1)
      const view = (p: typeof a): View => {
        const cam = w > h ? p.wide : p.tall
        const u = Math.min(w / cam.w, h / cam.h)
        return {
          x: Math.max(cam.on[0] * w, cam.from ?? 0) - cam.at[0] * u,
          y: cam.on[1] * h - cam.at[1] * u,
          u,
        }
      }
      const [va, vb] = [view(a), view(b)]
      const at = (c: number) => look(a, va, b, () => vb, box, c)
      let largest = at(0).ball
      let before = at(0)
      for (let c = 0.01; c < b.contact; c += 0.01) {
        const now = at(c)
        expect(Math.hypot(now.ball.x - before.ball.x, now.ball.y - before.ball.y)).toBeLessThan(
          0.09 * Math.max(w, h),
        )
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

  it('the camera is where the server drew it when the ball is struck', () => {
    for (const p of plays) expect(riseAt(p, p.contact), p.sport).toBe(0)
  })

  // [banner's width, height, where the logo ends right and below], as the page has them.
  it.each([
    [320, 240, 172, 45],
    [360, 240, 172, 45],
    [390, 240, 172, 45],
    [430, 240, 172, 45],
    [768, 240, 224, 50],
    [532, 768, 236, 62],
    [614, 820, 236, 62],
    [666, 720, 236, 62],
    [710, 768, 236, 62],
    [749, 900, 236, 62],
    [998, 1080, 236, 62],
    [1331, 1440, 236, 62],
  ])('in a banner of %i by %i no ball is ever over the logo', (w, h, right, below) => {
    const strip = h === 240
    const view = (p: Play, c: number): View => {
      const cam = strip ? p.wide : p.tall
      const u = Math.min(w / cam.w, h / cam.h)
      const v = {
        x: Math.max(cam.on[0] * w, cam.from ?? 0) - cam.at[0] * u,
        y: cam.on[1] * h - cam.at[1] * u,
        u,
      }
      return cameraAt(p, v, c, strip)
    }
    const box = { w, h, logo: [right, below] as const }
    plays.forEach((a, i) => {
      const b = playAt(i + 1)
      let before: { x: number; y: number } | undefined
      for (let c = 0; c < lasts(b); c += 0.01) {
        const { ball } = look(a, view(a, lasts(a)), b, (t) => view(b, t), box, c)
        // And making way for it is no jump.
        if (before)
          expect(Math.hypot(ball.x - before.x, ball.y - before.y)).toBeLessThan(
            0.09 * Math.max(w, h),
          )
        before = ball
        const gap = Math.hypot(Math.max(0, ball.x - right), Math.max(0, ball.y - below))
        expect(gap, `${b.sport} at ${c.toFixed(2)}`).toBeGreaterThanOrEqual(
          ball.k * (c < b.arrive ? Math.max(reachOf(a.ball), reachOf(b.ball)) : reachOf(b.ball)),
        )
      }
    })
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
