import type { Part } from '../body'
import { lasts, mayMove, OPENS, step, still, type Beat, type Stops } from './clock'
import { LEAN, lean, look, type Box, type InAir, type View } from './flight'
import { playAt, PLAYS } from './index'
import { DRIFT, type Play, type Shape } from './play'
import { ballAt, slotClass, slotMarkup } from './slot'

/*
 * Moves the banner the server drew (Rally.tsx). Courts stand still and are painted once; the ball
 * and the opening edge only take transforms; what is drawn again each frame are the people.
 */

type Path = { el: Element; d?: string; t?: string; o?: number }
type Slot = {
  play: Play
  el: HTMLElement
  cut: HTMLElement
  inner: HTMLElement
  cam: HTMLElement
  people: SVGElement
  ball: SVGElement
  shapes: Path[]
  view: View
}

const DESKTOP = '(min-width: 1024px)'
/** The strip's button takes this much of its corner, in pixels (styles/rally.css). */
const STOP = 48

function slotOf(el: HTMLElement, play: Play): Slot {
  const cut = el.firstElementChild as HTMLElement
  const inner = cut.firstElementChild as HTMLElement
  const cam = inner.firstElementChild as HTMLElement
  const [, people, ball] = cam.children as unknown as [SVGElement, SVGElement, SVGElement]
  const shapes = [...people.querySelectorAll('[data-l] > *')].map((s) => ({ el: s }))
  return { play, el, cut, inner, cam, people, ball, shapes, view: { x: 0, y: 0, u: 1 } }
}

function paint(slot: Slot, c: number) {
  let i = 0
  for (const layer of slot.play.layers)
    for (const p of layer.draw(c, c).parts as Part[]) {
      const s = slot.shapes[i++]
      if (!s) return
      if (p.d !== undefined && p.d !== s.d) s.el.setAttribute('d', (s.d = p.d))
      if (p.t !== s.t) s.el.setAttribute('transform', (s.t = p.t) ?? '')
      if (p.o !== s.o) s.el.setAttribute('opacity', String((s.o = p.o) ?? 1))
    }
}

export type Rally = {
  set: (stops: Partial<Pick<Stops, 'paused' | 'typing'>>) => void
  stop: () => void
}

/** Takes over the still picture in `root`, which shows play `first` at its contact. */
export function start(root: HTMLElement, first: number): Rally {
  const quiet = matchMedia('(prefers-reduced-motion: reduce)')
  const desktop = matchMedia(DESKTOP)
  const stops: Stops = { paused: false, typing: false, unseen: true, reduced: quiet.matches }
  const slots = new Map<number, Slot>()
  let box: Box = { w: 1, h: 1 }
  let shape: Shape = desktop.matches ? 'panel' : 'strip'
  const play = (turn: number) => playAt(turn, shape)
  let beat: Beat = still(first, play(first))
  let frame = 0
  let last = 0

  // The other shape's still is not needed any more.
  for (const el of [...root.children])
    if (el.classList.contains(shape))
      slots.set(first % PLAYS, slotOf(el as HTMLElement, play(first)))
    else el.remove()

  const measure = (s: Slot) => {
    const css = getComputedStyle(s.cam)
    s.view = { x: parseFloat(css.left), y: parseFloat(css.top), u: parseFloat(css.width) / 100 }
  }
  /** The slot of a turn, made when it is first asked for and kept. */
  const slot = (turn: number): Slot => {
    const i = turn % PLAYS
    let s = slots.get(i)
    if (!s) {
      const el = document.createElement('div')
      el.className = slotClass(shape)
      el.innerHTML = slotMarkup(play(turn), play(turn).arrive)
      root.append(el)
      slots.set(i, (s = slotOf(el, play(turn))))
      measure(s)
    }
    return s
  }

  const setBall = ({ ball, view: v }: Slot, b: InAir) => {
    ball.style.transform = ballAt((b.x - v.x) / v.u, (b.y - v.y) / v.u, b.k / v.u, b.turn)
  }
  /** The part of a slot on the open side of the edge; all of it without one. */
  const open = (s: Slot, edge: number | null, goes: number) => {
    if (edge === null) {
      s.cut.style.transform = s.inner.style.transform = 'none'
      return
    }
    // The box leans about its middle; its leading side is moved to the edge.
    const x = goes > 0 ? edge - box.w - lean(box) : edge + lean(box)
    s.cut.style.transform = `translate3d(${x.toFixed(2)}px,0,0) skewX(${-LEAN}deg)`
    s.inner.style.transform = `skewX(${LEAN}deg) translate3d(${(-x).toFixed(2)}px,0,0)`
  }

  const draw = () => {
    const { turn, c } = beat
    const now = slot(turn)
    const old = slot(turn + PLAYS - 1)
    const oldEnd = lasts(old.play)
    const seen = look(old.play, old.view, now.play, now.view, box, c)
    const changing = seen.edge !== null
    for (const s of slots.values()) {
      const on = s === now ? 2 : s === old && changing ? 1 : 0
      s.el.style.visibility = on ? 'visible' : 'hidden'
      s.el.style.zIndex = String(on)
    }
    open(now, seen.edge, old.play.goes)
    now.cut.dataset.from = old.play.goes > 0 ? 'left' : 'right'
    paint(now, c)
    setBall(now, seen.ball)
    const late = Math.max(0, 1 - c / now.play.arrive) ** 2
    now.people.style.transform = `translate3d(${(-old.play.goes * DRIFT[shape] * late).toFixed(2)}%,0,0)`
    if (changing) {
      open(old, null, 1)
      paint(old, oldEnd + c)
      setBall(old, seen.ball)
    }
  }

  const tick = (now: number) => {
    frame = 0
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    beat = step(beat, dt, stops, play)
    draw()
    // The next court is made ready while this one plays, not when its turn comes.
    if (beat.c > play(beat.turn).arrive * OPENS[1]) slot(beat.turn + 1)
    if (mayMove(stops) || beat.rate > 0) frame = requestAnimationFrame(tick)
  }
  const wake = () => {
    if (frame || stops.unseen) return
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  let onScreen = false
  const see = () => {
    stops.unseen = document.hidden || !onScreen
    wake()
  }
  const io = new IntersectionObserver((entries) => {
    onScreen = entries.at(-1)!.isIntersecting
    see()
  })
  const ro = new ResizeObserver(() => {
    const now: Shape = desktop.matches ? 'panel' : 'strip'
    if (now !== shape) {
      // A phone turned or a window drawn wider: the same sport in its other shape.
      shape = now
      for (const s of slots.values()) s.el.remove()
      slots.clear()
      beat = still(beat.turn, play(beat.turn))
    }
    const at = root.getBoundingClientRect()
    const end = root.parentElement?.querySelector('a svg')?.getBoundingClientRect()
    box = {
      w: root.clientWidth,
      h: root.clientHeight,
      logo: end && [end.right - at.left, end.bottom - at.top],
      button: shape === 'strip' ? [root.clientWidth - STOP, STOP] : undefined,
    }
    for (const s of slots.values()) measure(s)
    if (!frame) draw()
  })
  const calm = () => {
    stops.reduced = quiet.matches
    wake()
  }
  io.observe(root)
  ro.observe(root)
  document.addEventListener('visibilitychange', see)
  quiet.addEventListener('change', calm)

  return {
    set: (s) => {
      Object.assign(stops, s)
      wake()
    },
    stop: () => {
      cancelAnimationFrame(frame)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', see)
      quiet.removeEventListener('change', calm)
    },
  }
}
