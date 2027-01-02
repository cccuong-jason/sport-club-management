/*
 * The moving thumb (ADR 0092). Adapted from RubberSegment of React Bits (https://reactbits.dev, commit 4c1952cc),
 * Copyright (c) 2026 David Haz, MIT + Commons Clause: LICENSE-react-bits.md.
 * Changed: it serves every track of the page from one place and follows what the page says is chosen, so links,
 * buttons and radios stay what they are; the thumb exists only while it moves; two axes; framer-motion's own parts.
 */
import { JSAnimation, motionValue, type MotionValue } from 'framer-motion/dom'
import {
  axesOf,
  clamp,
  held,
  landing,
  speedOf,
  stretched,
  wayTo,
  type Axis,
  type Sample,
  type Slot,
} from './slots'
import { SLOT, TRACK, chosenOf, nameOf, scrollerOf, slotsOf, trackOf } from './tracks'

const AXES = ['x', 'y'] as const
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1]
/** ms: the stretch, when the contraction takes over, the contraction, one after a flick, the last settling. */
const STRETCH = 190
const HANDOFF = 105
const CONTRACT = 300
const BOUNCE = 400
const RELAX = 160
/** px the back edge goes too far before it settles. */
const SQUASH = 3
const MAX_SPEED = 2000
/** px before a press becomes a drag. */
const DEADZONE = 4
/** ms until a choice that changed nothing is taken back: a page may take long to come, a button answers at once. */
const PATIENCE = { link: 10_000, button: 300 }

type Edge = MotionValue<number>
type Edges = Record<Axis, [Edge, Edge]>
type Ride = {
  track: HTMLElement
  items: HTMLElement[]
  slots: Slot[]
  copy: HTMLElement
  size: { x: number; y: number }
  round: string
  edges: Edges
  running: Map<Edge, JSAnimation<number>>
  /** The slot the thumb is at or on its way to. */
  at: number
  moving: boolean
  holding: boolean
  next?: ReturnType<typeof setTimeout>
  patience?: ReturnType<typeof setTimeout>
}
type Hold = {
  id: number
  track: HTMLElement
  start: Record<Axis, number>
  samples: Record<Axis, Sample[]>
  live?: { ride: Ride; axes: Axis[]; offset: Record<Axis, number>; size: Record<Axis, number> }
}

/** React must not meet a foreign child while it takes over the server's HTML. */
const ready = (track: Element) => Object.keys(track).some((k) => k.startsWith('__react'))

const now = (r: Ride): Slot => ({
  x: [r.edges.x[0].get(), r.edges.x[1].get()],
  y: [r.edges.y[0].get(), r.edges.y[1].get()],
})

/** Follows every track of the page until the function it returns is called. */
export function ride() {
  const rides = new Map<HTMLElement, Ride>()
  /** What was chosen before somebody touched the track. */
  const before = new WeakMap<Element, HTMLElement | null>()
  let hold: Hold | null = null
  let swallow = false

  // ---- the thumb: a copy of the track in the chosen colours, seen only inside the thumb's edges

  function paint(r: Ride) {
    if (!r.track.isConnected) return move(r)
    const { x, y } = now(r)
    r.copy.style.clipPath = `inset(${y[0]}px ${r.size.x - x[1]}px ${r.size.y - y[1]}px ${x[0]}px round ${r.round})`
  }

  function begin(track: HTMLElement, from: HTMLElement | null, edges?: Edges): Ride | null {
    const items = slotsOf(track)
    const at = from ? items.indexOf(from) : -1
    if (at < 0 || !ready(track)) return null
    const box = track.getBoundingClientRect()
    const slots = items.map((el): Slot => {
      const s = el.getBoundingClientRect()
      return {
        x: [s.left - box.left, s.right - box.left],
        y: [s.top - box.top, s.bottom - box.top],
      }
    })
    const copy = track.cloneNode(true) as HTMLElement
    copy.querySelectorAll('input').forEach((i) => i.remove())
    for (const el of [copy, ...copy.querySelectorAll('*')])
      for (const name of ['id', 'href', 'data-nav', 'aria-label']) el.removeAttribute(name)
    copy.setAttribute('aria-hidden', 'true')
    copy.inert = true
    copy.dataset.rubberCopy = ''
    copy.style.width = `${box.width}px`
    copy.style.height = `${box.height}px`
    const r: Ride = {
      track,
      items,
      slots,
      copy,
      size: { x: box.width, y: box.height },
      round: getComputedStyle(items[at]!).borderTopLeftRadius,
      edges: edges ?? {
        x: [motionValue(slots[at]!.x[0]), motionValue(slots[at]!.x[1])],
        y: [motionValue(slots[at]!.y[0]), motionValue(slots[at]!.y[1])],
      },
      running: new Map(),
      at,
      moving: false,
      holding: false,
    }
    rides.set(track, r)
    paint(r)
    track.append(copy)
    track.dataset.riding = ''
    return r
  }

  function halt(r: Ride) {
    clearTimeout(r.next)
    r.running.forEach((a) => a.stop())
    r.running.clear()
  }

  function end(r: Ride) {
    halt(r)
    clearTimeout(r.patience)
    r.copy.remove()
    delete r.track.dataset.riding
    delete r.track.dataset.held
    rides.delete(r.track)
    before.set(r.track, chosenOf(r.track))
  }

  /** The page drew the track again under the thumb: it goes on in the new one. */
  function move(r: Ride) {
    end(r)
    const name = nameOf(r.track)
    const track = [...document.querySelectorAll<HTMLElement>(TRACK)].find(
      (t) => name !== null && nameOf(t) === name && !rides.has(t),
    )
    const next = track && begin(track, chosenOf(track), r.edges)
    if (next) land(next, next.at)
  }

  // ---- moving it

  function run(
    r: Ride,
    edge: Edge,
    to: number,
    how: { type: 'spring' | 'keyframes'; duration: number; bounce?: number; velocity?: number },
    then?: () => void,
  ) {
    r.running.get(edge)?.stop()
    r.running.set(
      edge,
      new JSAnimation<number>({
        keyframes: [edge.get(), to],
        ...(how.type === 'keyframes' && { ease: EASE_OUT }),
        ...how,
        onUpdate: (v) => {
          edge.set(v)
          paint(r)
        },
        onComplete: () => {
          r.running.delete(edge)
          if (then) then()
          else if (r.running.size === 0) settle(r)
        },
      }),
    )
  }

  /** The front edge arrives, the back edge follows and is squashed a little. */
  function land(r: Ride, to: number, speed?: Record<Axis, number>, flick = false) {
    const slot = r.slots[to]!
    const from = now(r)
    r.at = to
    r.moving = true
    for (const axis of AXES) {
      const way = wayTo(from[axis], slot[axis])
      const [front, back] = way < 0 ? ([0, 1] as const) : ([1, 0] as const)
      const fast = (edge: Edge) =>
        clamp(speed ? speed[axis] : edge.getVelocity(), -MAX_SPEED, MAX_SPEED)
      const [lead, trail] = [r.edges[axis][front], r.edges[axis][back]]
      const spring = { type: 'spring', duration: CONTRACT, bounce: 0 } as const
      run(r, lead, slot[axis][front], {
        ...spring,
        ...(flick && way !== 0 && { duration: BOUNCE, bounce: 0.2 }),
        velocity: fast(lead),
      })
      const squash = way !== 0 && (!speed || flick)
      run(
        r,
        trail,
        slot[axis][back] + (squash ? way * SQUASH : 0),
        { ...spring, velocity: fast(trail) },
        squash ? () => run(r, trail, slot[axis][back], { ...spring, duration: RELAX }) : undefined,
      )
    }
  }

  function travel(r: Ride, to: number) {
    const [a, b] = [r.slots[r.at]!, r.slots[to]!]
    const steps = Math.abs(to - r.at)
    halt(r)
    r.at = to
    r.moving = true
    const both = axesOf([a, b]).length > 1
    for (const axis of AXES) {
      const wide = stretched(a[axis], b[axis], axesOf(r.slots).length > 1 ? 1 : steps, both)
      for (const i of [0, 1] as const)
        run(r, r.edges[axis][i], wide[i], { type: 'keyframes', duration: STRETCH }, () => {})
    }
    r.next = setTimeout(() => land(r, to), HANDOFF)
  }

  /** At rest the page's own CSS shows the thumb; until the page has changed, the copy stays. */
  function settle(r: Ride) {
    r.moving = false
    if (!r.holding && chosenOf(r.track) === r.items[r.at]) end(r)
  }

  /** Something else may still be true: then the thumb goes back to it. */
  function expect(r: Ride, item: HTMLElement) {
    clearTimeout(r.patience)
    r.patience = setTimeout(
      () => follow(r.track, true),
      PATIENCE[item.matches('a') ? 'link' : 'button'],
    )
  }

  /** Brings the thumb to what the page says is chosen. */
  function follow(track: HTMLElement, back = false) {
    const chosen = chosenOf(track)
    const r = rides.get(track)
    if (!r) {
      const from = before.get(track) ?? null
      before.set(track, chosen)
      if (!from || !chosen || from === chosen) return
      const started = begin(track, from)
      const to = started?.items.indexOf(chosen) ?? -1
      if (!started) return
      if (to < 0) end(started)
      else travel(started, to)
      return
    }
    if (r.holding) return
    const to = chosen ? r.items.indexOf(chosen) : -1
    if (to < 0) return end(r)
    if (to === r.at) {
      clearTimeout(r.patience)
      if (!r.moving) end(r)
    } else if (back || chosen !== before.get(track)) {
      clearTimeout(r.patience)
      before.set(track, chosen)
      travel(r, to)
    }
  }

  // ---- what the page and its reader do

  const note = (e: Event) => {
    const track = trackOf(e.target)
    if (track && !rides.has(track)) before.set(track, chosenOf(track))
  }

  const changes = new MutationObserver((records) => {
    const tracks = new Set<HTMLElement>()
    for (const { target, oldValue, attributeName } of records) {
      const el = target as HTMLElement
      const track = trackOf(el)
      if (!track || !el.matches(SLOT)) continue
      tracks.add(track)
      const was = attributeName === 'aria-current' ? oldValue !== null : oldValue === 'true'
      // Changed by the page itself, not by a press here.
      if (was && !rides.has(track)) before.set(track, el)
    }
    tracks.forEach((t) => follow(t))
  })

  /** A radio tells of its change in an event; React may still refuse it. */
  const onChange = (e: Event) => {
    const track = trackOf(e.target)
    if (track && (e.target as HTMLInputElement).type === 'radio')
      requestAnimationFrame(() => follow(track))
  }

  const onClickFirst = (e: MouseEvent) => {
    // The click that ends a drag is none; the one the drag makes is not the reader's.
    if (!swallow || !e.isTrusted) return
    swallow = false
    e.preventDefault()
    e.stopPropagation()
  }

  /** A link's thumb does not wait for its page. */
  const onClick = (e: MouseEvent) => {
    const track = trackOf(e.target)
    const item = (e.target as Element).closest<HTMLElement>(SLOT)
    if (!track || !item?.matches('a')) return
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const r = rides.get(track) ?? begin(track, chosenOf(track))
    const to = r?.items.indexOf(item) ?? -1
    if (!r) return
    if (to < 0) return end(r)
    if (to !== r.at) travel(r, to)
    else if (!r.moving) return settle(r)
    expect(r, item)
  }

  const where = (track: HTMLElement, e: PointerEvent) => {
    const box = track.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }

  const onDown = (e: PointerEvent) => {
    swallow = false
    const track = trackOf(e.target)
    if (!track || hold || e.button !== 0) return
    // A finger on a long row scrolls it.
    if (e.pointerType !== 'mouse' && (!track.dataset.rubberTouch || scrollerOf(track))) return
    const item = (e.target as Element).closest(SLOT)
    const r = rides.get(track)
    if (item && item === (r ? r.items[r.at] : chosenOf(track))) {
      const start = where(track, e)
      hold = {
        id: e.pointerId,
        track,
        start,
        samples: { x: [[e.timeStamp, start.x]], y: [[e.timeStamp, start.y]] },
      }
    }
  }

  const onMove = (e: PointerEvent) => {
    const h = hold
    if (!h || e.pointerId !== h.id) return
    const p = where(h.track, e)
    for (const axis of AXES) {
      h.samples[axis].push([e.timeStamp, p[axis]])
      if (h.samples[axis].length > 8) h.samples[axis].shift()
    }
    if (!h.live) {
      if (Math.hypot(p.x - h.start.x, p.y - h.start.y) < DEADZONE) return
      const r = rides.get(h.track) ?? begin(h.track, chosenOf(h.track))
      const axes = r ? axesOf(r.slots) : []
      if (!r || axes.length === 0) {
        if (r) end(r)
        hold = null
        return
      }
      halt(r)
      r.holding = true
      const at = now(r)
      h.live = {
        ride: r,
        axes,
        offset: { x: h.start.x - at.x[0], y: h.start.y - at.y[0] },
        size: { x: at.x[1] - at.x[0], y: at.y[1] - at.y[0] },
      }
      h.track.setPointerCapture(h.id)
      h.track.dataset.held = ''
    }
    const { ride: r, axes, offset, size } = h.live
    if (rides.get(h.track) !== r) return void (hold = null)
    for (const axis of axes) {
      const room = [
        Math.min(...r.slots.map((s) => s[axis][0])),
        Math.max(...r.slots.map((s) => s[axis][1])),
      ] as const
      const span = held(p[axis] - offset[axis], size[axis], room)
      r.edges[axis][0].set(span[0])
      r.edges[axis][1].set(span[1])
    }
    paint(r)
  }

  const letGo = () => {
    const live = hold?.live
    hold = null
    if (!live) return null
    live.ride.holding = false
    delete live.ride.track.dataset.held
    return rides.has(live.ride.track) ? live : null
  }

  const onUp = (e: PointerEvent) => {
    const h = hold
    if (!h || e.pointerId !== h.id) return
    const live = letGo()
    if (!live) return
    swallow = true
    setTimeout(() => (swallow = false))
    const r = live.ride
    const speed = { x: 0, y: 0 }
    for (const axis of live.axes) speed[axis] = speedOf(h.samples[axis], e.timeStamp)
    const { to, flick } = landing(r.slots, r.at, now(r), speed)
    const item = r.items[to]!
    land(r, to, speed, flick)
    if (item === chosenOf(r.track)) return
    expect(r, item)
    // Chosen as by a press: the link, the button or the radio does what it always does.
    item.click()
  }

  const onCancel = (e: PointerEvent) => {
    if (!hold || e.pointerId !== hold.id) return
    // A finger's pointer belonged to the slot first; the track takes it over when the drag begins.
    if (e.type === 'lostpointercapture' && e.target !== hold.track) return
    const live = letGo()
    if (live) land(live.ride, live.ride.at)
  }

  const noGhost = (e: DragEvent) => {
    if (trackOf(e.target)) e.preventDefault()
  }

  /** What was measured is no longer true. */
  const onResize = () => {
    hold = null
    ;[...rides.values()].forEach(end)
  }

  const off = new AbortController()
  const { signal } = off
  const first = { signal, capture: true }
  document.addEventListener('pointerdown', note, first)
  document.addEventListener('keydown', note, first)
  document.addEventListener('pointerdown', onDown, { signal })
  document.addEventListener('pointermove', onMove, { signal })
  document.addEventListener('pointerup', onUp, { signal })
  document.addEventListener('pointercancel', onCancel, { signal })
  document.addEventListener('lostpointercapture', onCancel, { signal })
  document.addEventListener('click', onClickFirst, first)
  document.addEventListener('click', onClick, { signal })
  document.addEventListener('change', onChange, { signal })
  document.addEventListener('dragstart', noGhost, { signal })
  addEventListener('resize', onResize, { signal })
  changes.observe(document.body, {
    subtree: true,
    attributeOldValue: true,
    attributeFilter: ['aria-current', 'aria-pressed', 'aria-selected'],
  })
  return () => {
    off.abort()
    changes.disconnect()
    onResize()
  }
}
