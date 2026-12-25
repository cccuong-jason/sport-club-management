import { frameOf, trailPath, type Frame, type Point } from './figure'
import {
  actionOf,
  lookPose,
  momentOf,
  restPose,
  runPose,
  stillPose,
  tipOf,
  type Action,
  type BallAt,
  type Moment,
  type Move,
} from './moves'
import { POSES, blend, clamp, ease, type Pose } from './pose'

/*
 * Moves the players the server drew (ADR 0061). Its own lazy chunk: PlayerWake and the join button
 * load it. One animation loop for all of them, and only while one is on screen, in a visible tab
 * and has something to do: a player goes twice, breathes for a while and then stands still, until
 * the reader points at it or its state changes.
 */

const GOES = 2
/** Seconds of calm after the last go before the drawing rests. */
const CALM = 14
/** The join: the body fills the kit, then one go. */
const FILL = 0.85
const NUMBER_AT = 0.45
const GO_AT = 1.15

type Rig = {
  svg: SVGSVGElement
  parts: Map<string, Element>
  seen: boolean
  /** Seconds on this player's own clock, which stands still with the loop. */
  t: number
  /** Where the current go began, how many are left after it, and the moment of it to wait at
   *  first; null while calm. */
  go: { at: number; left: number; from?: number } | null
  calmSince: number
  /** The pose on screen, and the one to ease away from. */
  pose: Pose
  from: Pose
  wear: number
  join: { at: number; served: boolean; went: boolean } | null
  trail: Point[]
}

const rigs = new Map<SVGSVGElement, Rig>()
let last = 0
let frame = 0
let reduced: MediaQueryList | undefined
let watcher: IntersectionObserver | undefined

const moveOf = (svg: SVGSVGElement) => svg.dataset.player as Move
const startOf = (svg: SVGSVGElement, a: Action) =>
  momentOf(a, Number(svg.dataset.moment ?? 0) as Moment)
const wornOf = (svg: SVGSVGElement) => Number(svg.dataset.wear ?? 0)
const actionFor = (svg: SVGSVGElement) =>
  moveOf(svg) === 'play' ? actionOf(svg.dataset.sport ?? null) : null

const set = (el: Element | undefined, name: string, value: string) => {
  if (el && el.getAttribute(name) !== value) el.setAttribute(name, value)
}
const collect = (svg: SVGSVGElement) =>
  new Map([...svg.querySelectorAll('[data-p]')].map((el) => [el.getAttribute('data-p')!, el]))

/** When each part of the body appears while the kit fills, from the boots up. */
const FILLS = [
  ['nLeg', 0],
  ['fLeg', 0],
  ['nArm', 1.4],
  ['fArm', 1.4],
  ['nHand', 1.7],
  ['fHand', 1.7],
  ['neck', 2.4],
  ['head', 2.7],
] as const

/** Between empty and worn the parts are set one by one; else the stylesheet reads `data-wear`. */
function paintWear(rig: Rig) {
  const w = rig.wear
  const own = rig.join !== null || (w > 0 && w < 1)
  const style = (part: string, v: number) => {
    const el = rig.parts.get(part) as SVGElement | undefined
    if (el) el.style.opacity = own ? String(clamp(v)) : ''
  }
  for (const [part, from] of FILLS) style(part, w * 4 - from)
  style('inside', 1 - (w * 4 - 2.4))
  if (own) rig.svg.dataset.filled = w > NUMBER_AT ? '1' : '0'
  else delete rig.svg.dataset.filled
}

function paint(rig: Rig, f: Frame) {
  for (const [name, d] of Object.entries(f.d)) set(rig.parts.get(name), 'd', d)
  for (const [name, at] of Object.entries(f.at)) set(rig.parts.get(name), 'transform', at)
}

/** The ball, the trail, the shards and the shake of one go; `c` null between goes. */
function paintPlay(rig: Rig, a: Action, f: Frame, c: number | null) {
  const { parts, svg } = rig
  const waits: BallAt | null = a.rest
    ? { at: a.rest, turn: 0, show: clamp((rig.t - rig.calmSince) * 2) }
    : null
  const ball = c === null ? waits : a.ballAt(c, f)
  const el = parts.get('ball')
  if (el) {
    if (ball)
      set(
        el,
        'transform',
        `translate(${ball.at[0].toFixed(1)} ${ball.at[1].toFixed(1)}) rotate(${ball.turn.toFixed(0)})`,
      )
    set(el, 'opacity', (ball?.show ?? 0).toFixed(2))
  }
  if (c !== null && c > a.trail.from && c < a.trail.to) {
    rig.trail.push(tipOf(a, f))
    if (rig.trail.length > 9) rig.trail.shift()
  } else rig.trail.shift()
  set(parts.get('trail'), 'd', trailPath(rig.trail, a.trail.width))

  const hit = c === null ? 9 : (c - a.impact) / 0.3
  const on = hit >= 0 && hit < 1
  if (on) {
    const [x, y] = a.ballAt(a.impact, f).at
    set(parts.get('shards'), 'transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
  }
  for (let i = 0; i < 9; i++) {
    const s = parts.get(`shard${i}`)
    set(s, 'opacity', on ? (1 - hit * hit).toFixed(2) : '0')
    if (on)
      set(
        s,
        'transform',
        `rotate(${-125 + i * 25}) translate(${(16 + hit * 62).toFixed(1)} 0) scale(${(1.1 - hit * 0.7).toFixed(2)})`,
      )
  }
  // Only the drawing shakes, never the words beside it.
  const k = on ? (1 - hit) * 5 : 0
  svg.style.translate = k
    ? `${(Math.sin(rig.t * 95) * k).toFixed(1)}px ${(Math.cos(rig.t * 80) * k * 0.7).toFixed(1)}px`
    : ''
}

function step(rig: Rig, dt: number) {
  const { svg } = rig
  // A refreshed page may have drawn the inside anew.
  if (!rig.parts.get('shirt')?.isConnected) rig.parts = collect(svg)
  rig.t += dt
  const { t } = rig
  const move = moveOf(svg)
  const action = actionFor(svg)

  const { join } = rig
  if (join) {
    join.served ||= wornOf(svg) === 1
    const j = t - join.at
    if (join.served && wornOf(svg) === 0) rig.join = null
    else {
      rig.wear = Math.max(rig.wear, ease(clamp(j / FILL)))
      if (j >= GO_AT && !join.went) {
        join.went = true
        rig.from = rig.pose
        if (action) rig.go = { at: t, left: 0 }
      }
      // From here on the page says it too: it has drawn the player's place.
      if (join.went && !rig.go && join.served) rig.join = null
    }
  } else {
    const to = wornOf(svg)
    rig.wear =
      to > rig.wear ? Math.min(to, rig.wear + dt / FILL) : Math.max(to, rig.wear - dt / 0.4)
  }
  paintWear(rig)

  let pose: Pose
  let c: number | null = null
  if (rig.go && action) {
    c = Math.max(rig.go.from ?? 0, t - rig.go.at)
    if (c >= action.seconds) {
      if (rig.go.left > 0) {
        rig.from = rig.pose
        rig.go = { at: t, left: rig.go.left - 1 }
        c = 0
      } else {
        rig.go = null
        rig.calmSince = t
        rig.from = rig.pose
        c = null
      }
    }
  }
  if (c !== null && action) {
    pose = action.pose(c)
    if (rig.go?.from === undefined && c < 0.3) pose = blend(rig.from, pose, ease(c / 0.3))
  } else if (move === 'run') pose = runPose(t)
  else if (move === 'stand') pose = POSES.stand
  else {
    const calm = t - rig.calmSince
    const next = action ? restPose(calm) : lookPose(calm)
    pose = calm < 0.4 ? blend(rig.from, next, ease(calm / 0.4)) : next
  }
  rig.pose = pose
  const f = frameOf(pose, t)
  paint(rig, f)
  if (action) paintPlay(rig, action, f, c)
  if (move === 'run')
    for (let i = 0; i < 4; i++)
      set(
        rig.parts.get(`rush${i}`),
        'transform',
        `translate(${(-50 - ((t * 5 + i * 0.4) % 1) * 60).toFixed(1)})`,
      )
}

const busy = (r: Rig) =>
  r.seen &&
  (moveOf(r.svg) === 'run' ||
    r.go !== null ||
    r.join !== null ||
    r.trail.length > 0 ||
    r.wear !== wornOf(r.svg) ||
    r.t - r.calmSince < CALM)

const awake = () => !document.hidden && !reduced?.matches && [...rigs.values()].some(busy)

function tick(now: number) {
  frame = 0
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
  last = now
  // A page the reader left takes its players with it.
  for (const svg of rigs.keys()) if (!svg.isConnected) rigs.delete(svg)
  for (const rig of rigs.values()) if (busy(rig)) step(rig, dt)
  if (awake()) frame = requestAnimationFrame(tick)
}

function wake() {
  if (frame || !awake()) return
  last = performance.now()
  frame = requestAnimationFrame(tick)
}

/** Back to the server's picture, at once. */
function settle(rig: Rig) {
  rig.join = null
  rig.go = null
  rig.trail = []
  rig.wear = wornOf(rig.svg)
  paintWear(rig)
  const f = frameOf(
    stillPose(
      moveOf(rig.svg),
      rig.svg.dataset.sport ?? null,
      Number(rig.svg.dataset.moment ?? 0) as Moment,
    ),
  )
  paint(rig, f)
  const a = actionFor(rig.svg)
  if (a) paintPlay(rig, a, f, startOf(rig.svg, a))
}

function replay(rig: Rig) {
  if (rig.go || rig.join || reduced?.matches) return
  rig.from = rig.pose
  if (actionFor(rig.svg)) rig.go = { at: rig.t, left: 0 }
  else rig.calmSince = rig.t
  wake()
}

const states = new MutationObserver((changes) => {
  for (const { target } of changes) {
    const rig = rigs.get(target as SVGSVGElement)
    // Somebody came: the action. Somebody left: the body only fades.
    if (rig && !rig.join && rig.wear < wornOf(rig.svg)) replay(rig)
  }
  wake()
})

function add(svg: SVGSVGElement): Rig {
  const known = rigs.get(svg)
  if (known) return known
  if (!watcher) {
    watcher = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const rig = rigs.get(e.target as SVGSVGElement)
        if (rig) rig.seen = e.isIntersecting
      }
      wake()
    })
    reduced = matchMedia('(prefers-reduced-motion: reduce)')
    reduced.addEventListener('change', () => {
      if (reduced?.matches) rigs.forEach(settle)
      else wake()
    })
    document.addEventListener('visibilitychange', wake)
  }
  const action = actionFor(svg)
  const still = stillPose(
    moveOf(svg),
    svg.dataset.sport ?? null,
    Number(svg.dataset.moment ?? 0) as Moment,
  )
  const rig: Rig = {
    svg,
    parts: collect(svg),
    seen: false,
    t: 0,
    // Goes on from the very moment the server drew, a little later in a line.
    go: action && {
      at: Number(svg.dataset.shift ?? 0) - startOf(svg, action),
      left: GOES - 1,
      from: startOf(svg, action),
    },
    calmSince: 0,
    pose: still,
    from: still,
    wear: wornOf(svg),
    join: null,
    trail: [],
  }
  rigs.set(svg, rig)
  watcher.observe(svg)
  states.observe(svg, { attributes: true, attributeFilter: ['data-wear'] })
  const stage = svg.closest('[data-stage]') ?? svg
  stage.addEventListener('pointerenter', (e) => {
    if ((e as PointerEvent).pointerType === 'mouse') replay(rig)
  })
  return rig
}

/** Keeps a drawn player moving until the returned function is called. */
export function animate(svg: SVGSVGElement): () => void {
  add(svg)
  return () => {
    watcher?.unobserve(svg)
    rigs.delete(svg)
  }
}

/**
 * The moment a place is confirmed, once: the body fills the kit, then the sport's action. Call it
 * only after the server said so. Under reduced motion the page's own refresh shows the result.
 */
export function celebrateJoin(root: ParentNode = document) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  for (const svg of root.querySelectorAll<SVGSVGElement>('svg[data-joins]')) {
    const rig = add(svg)
    rig.go = null
    rig.trail = []
    rig.from = rig.pose
    rig.calmSince = rig.t
    rig.join = { at: rig.t, served: false, went: false }
  }
  wake()
}
