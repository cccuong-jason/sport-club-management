import type { FinderSport } from '@/lib/finder'
import { closePicture, ROOM, TALL, WAITING } from '../art'
import { KINDS, keepOffWords, makeBall, stepBalls, type Ball, type Space } from './balls'
import { sheetOf, turned } from './turning'
import { between, clamp, stageOf, whileSeen } from './stage'

/*
 * The changing room: a light that follows the pointer, shirts on hooks, balls to kick and throw, a wall
 * that is painted over (ADR 0081).
 */

/** `f`: where it comes to lie, as a share of what is in view. */
type Plan = readonly { sport: FinderSport; f: number }[]
const OPENING: Record<'wide' | 'tall', Plan> = {
  // All from the right, the one with the longest way first, so that none runs into another.
  wide: [
    { sport: 'badminton', f: 0.46 },
    { sport: 'tennis', f: 0.6 },
    { sport: 'pickleball', f: 0.73 },
    { sport: 'football', f: 0.88 },
  ],
  tall: [
    { sport: 'football', f: 0.24 },
    { sport: 'pickleball', f: 0.68 },
    { sport: 'tennis', f: 0.83 },
  ],
}
/** The chosen sport's balls: where they drop, how large, after how long. */
const CHOSEN = {
  wide: [
    { f: 0.5, size: 1.08, wait: 0 },
    { f: 0.68, size: 0.9, wait: 170 },
    { f: 0.86, size: 1.1, wait: 330 },
  ],
  tall: [
    { f: 0.28, size: 1.29, wait: 0 },
    { f: 0.8, size: 0.78, wait: 190 },
  ],
} as const

/** A picture of a ball is a little wider than the ball. */
const AIR = 1.05
const TICK = 1 / 120
/** Where the brush's mask stands before and after the stroke (styles/landing/room.css). */
const BARE = 'calc(-2300 * var(--u)) 0'
const PAINTED = 'calc(-640 * var(--u)) 0'

type Shirt = { el: HTMLElement; angle: number; speed: number; slide: number; slideSpeed: number }
type Drawn = Ball & { el: HTMLElement; dim: HTMLElement; shade: HTMLElement; size: number }

export type RoomEffects = {
  /** A sport was chosen; null: any. */
  sport(sport: FinderSport | null): void
  /** A day was chosen: its number is on the shirts already. */
  day(): void
  /** Anything else was chosen. */
  nudge(): void
  /** The search: a kick for every ball, then `go`. */
  search(go: () => void): void
  stop(): void
}

export function startRoom(room: HTMLElement, calm: boolean): RoomEffects {
  const end = new AbortController()
  const { signal } = end
  const form = matchMedia(TALL)
  const tall = () => form.matches
  const art = () => ROOM[tall() ? 'tall' : 'wide']
  const stage = stageOf(room, () => art().w)
  const picture = room.querySelector<HTMLElement>('[data-stage]')!
  const board = room.querySelector<HTMLElement>('.lp-board')
  const back = room.querySelector<HTMLElement>('.lp-back')!
  const dark = room.querySelector<HTMLElement>('.lp-dark')!
  const lamps = room.querySelector<HTMLElement>('.lp-lamps')!
  const paint = room.querySelector<HTMLElement>('.lp-paint')!
  const lead = room.querySelector<HTMLElement>('#landing-lead')!
  const shirts: Shirt[] = [...room.querySelectorAll<HTMLElement>('.lp-shirt')].map((el) => ({
    el,
    angle: 0,
    speed: 0,
    slide: 0,
    slideSpeed: 0,
  }))
  const dims = shirts.map((s) => s.el.querySelector<HTMLElement>('.lp-dim > img')!)
  const hook = (i: number) => art().shirts[i]!.hook
  /** Which way is out for shirt `i`: away from the one that waits. */
  const away = (i: number) => (hook(i)[0] < hook(WAITING)[0] ? -1 : 1)
  const balls: Drawn[] = []
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const after = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      run()
    }, ms)
    timers.add(timer)
  }

  let space: Space
  function measure() {
    stage.measure()
    const { unit } = art()
    const outer = room.getBoundingClientRect()
    const w = lead.getBoundingClientRect()
    const gap = 8 / stage.u
    const inX = (x: number) => (x - outer.left - stage.x) / stage.u
    const inY = (y: number) => (y - outer.top - stage.y) / stage.u
    const left = -stage.x / stage.u
    const sign = board?.getBoundingClientRect()
    space = {
      // They lie on the strip with the numbers.
      floor: sign ? inY(sign.top) : art().floor,
      unit,
      left,
      right: left + room.clientWidth / stage.u,
      // Not shown on a phone.
      words: w.width
        ? {
            left: inX(w.left) - gap,
            right: inX(w.right) + gap,
            top: inY(w.top) - gap,
            bottom: inY(w.bottom) + gap,
          }
        : null,
    }
    for (const b of balls) fit(b)
    if (calm) still()
  }

  // ---- balls ----------------------------------------------------------------------------------

  function fit(b: Drawn) {
    b.size = b.r * 2 * AIR * stage.u
    b.el.style.width = b.el.style.height = `${b.size}px`
    b.el.style.backgroundSize = `${b.size * 4}px ${b.size * 4}px`
    b.shade.style.width = `${b.r * 2.1 * stage.u}px`
    b.shade.style.height = `${b.r * 0.42 * stage.u}px`
  }
  /** Which set of balls is on its way; a later choice drops what an earlier one still waits for. */
  let round = 0
  async function add(ball: Ball) {
    const mine = round
    const src = await sheetOf(ball.sport, tall()).catch(() => null)
    if (!src || signal.aborted || mine !== round) return
    const el = document.createElement('i')
    const dim = document.createElement('i')
    const shade = document.createElement('i')
    el.className = 'lp-ball'
    dim.className = 'lp-dim'
    dim.dataset.ball = ball.sport
    el.append(dim)
    shade.className = 'lp-shade'
    el.style.backgroundImage = `url(${src})`
    picture.append(shade, el)
    const drawn: Drawn = Object.assign(ball, { el, dim, shade, size: 0 })
    balls.push(drawn)
    fit(drawn)
    keepOffWords(drawn, space)
    draw(drawn, 1)
  }
  function remove(b: Drawn) {
    b.el.remove()
    b.shade.remove()
    balls.splice(balls.indexOf(b), 1)
  }
  function draw(b: Drawn, light: number) {
    const { position, rest } = turned(b.turn, b.size)
    b.el.style.backgroundPosition = position
    b.el.style.transform = `translate(${b.x * stage.u - b.size / 2}px, ${b.y * stage.u - b.size / 2}px) rotate(${rest}rad)`
    b.dim.style.opacity = (1 - light).toFixed(2)
    b.dim.style.setProperty('--frame', position)
    const up = clamp((space.floor - b.low - b.y) / (space.unit * 2.2), 0, 1)
    b.shade.style.transform = `translate(${(b.x - b.r * 1.05) * stage.u}px, ${(space.floor - b.r * 0.25) * stage.u}px) scale(${1 - up * 0.75})`
    b.shade.style.opacity = up > 0.94 ? '0' : '1'
  }
  /** Somebody who wants no motion sees them where they would come to rest. */
  function still() {
    for (const b of balls) {
      b.y = space.floor - b.low
      keepOffWords(b, space)
      draw(b, 1)
    }
  }
  const across = (f: number) => space.left + (space.right - space.left) * f

  function opening() {
    const plan = OPENING[tall() ? 'tall' : 'wide']
    plan.forEach(({ sport, f }, i) => {
      const { unit, floor } = space
      const kind = KINDS[sport]
      const y = floor - kind.low * kind.r * unit
      if (calm) return void add(makeBall(sport, unit, { x: across(f), y }))
      const mine = round
      after(i * 210 + 100, () => {
        if (mine !== round) return
        const walled = space.words && floor - y + kind.r * unit > floor - space.words.bottom
        const from = i % 2 || walled || !tall() ? space.right + unit * 0.4 : space.left - unit * 0.4
        const thrown = kind.flat ? unit * 2 : 0
        void add(
          makeBall(sport, unit, {
            x: from,
            y: y - thrown,
            vx: (across(f) - from) * kind.roll * 1.02,
            vy: -thrown,
          }),
        )
      })
    })
  }
  function clear() {
    round += 1
    for (const b of [...balls]) remove(b)
  }
  function kickOut() {
    round += 1
    const { unit, left, right } = space
    for (const b of balls) {
      b.out = true
      const to = b.x < (left + right) / 2 && !space.words ? -1 : b.x < left + unit ? -1 : 1
      b.vx = to * unit * between(7, 11)
      b.vy = -unit * between(2, 5)
      b.spin = b.vx / b.r
    }
  }

  // ---- the pointer ------------------------------------------------------------------------------

  const glow = { x: 0, y: 0, toX: 0, toY: 0 }
  const home = () => {
    const [x, y] = hook(WAITING)
    Object.assign(glow, { x, y: y + 250, toX: x, toY: y + 250 })
  }
  const lean = { x: 0.5, y: 0.5, toX: 0.5, toY: 0.5 }
  let moved = 0
  let last: { x: number; y: number; t: number } | null = null
  let held: Drawn | null = null
  let since = 0
  const overBar = (e: PointerEvent) => (e.target as Element).closest('.lp-bar') !== null

  if (!calm) {
    room.addEventListener(
      'pointermove',
      (e) => {
        const [x, y] = stage.at(e)
        const now = performance.now()
        const box = room.getBoundingClientRect()
        lean.toX = (e.clientX - box.left) / box.width
        lean.toY = (e.clientY - box.top) / box.height
        const { unit } = space
        if (last) {
          const dt = Math.max(8, now - last.t) / 1000
          const vx = clamp((x - last.x) / dt, -4200, 4200)
          const vy = clamp((y - last.y) / dt, -3200, 3200)
          shirts.forEach((s, i) => {
            const at = art().shirts[i]!
            if (x > at.x && x < at.x + at.w && y > at.y && y < at.y + at.h)
              s.speed = clamp(s.speed - vx * 0.00022 * ((y - at.hook[1]) / at.h), -2.6, 2.6)
          })
          if (held) {
            held.x = x
            held.y = Math.min(y, space.floor - held.low)
            held.vx = held.vx * 0.6 + vx * 0.4
            held.vy = held.vy * 0.6 + vy * 0.4
            held.turn += vx * 0.00002
            keepOffWords(held, space)
          } else if (e.pointerType === 'mouse' && !overBar(e))
            for (const b of balls) {
              const near = Math.hypot(x - b.x, y - b.y) < b.r * 1.05
              if (!near || Math.hypot(vx, vy) < 260 || now - b.kicked < 260) continue
              b.kicked = now
              b.vx += clamp(vx * 0.32, -unit * 5, unit * 5)
              b.vy = Math.min(b.vy, 0) - unit * between(1.6, 2.6) - Math.max(0, -vy * 0.3)
            }
        }
        last = { x, y, t: now }
        glow.toX = x
        glow.toY = y
        moved = now
      },
      { signal, passive: true },
    )
    room.addEventListener(
      'pointerdown',
      (e) => {
        if (overBar(e)) return
        const [x, y] = stage.at(e)
        const b = [...balls]
          .reverse()
          .find((q) => !q.out && Math.hypot(x - q.x, y - q.y) < q.r * 1.15)
        if (!b) return
        held = b
        b.vx = b.vy = 0
        since = performance.now()
        last = { x, y, t: since }
        // No selecting; a finger may still go on to scroll the page (`touch-action: pan-y`).
        if (e.pointerType === 'mouse') e.preventDefault()
      },
      { signal },
    )
    addEventListener(
      'pointerup',
      () => {
        if (!held) return
        const b = held
        held = null
        const { unit } = space
        if (performance.now() - since < 220 && Math.hypot(b.vx, b.vy) < 300) {
          b.vy = -unit * between(6.5, 8)
          b.vx = between(-1, 1) * unit * 1.6
          b.spin = (b.vx / b.r) * 2
        } else {
          b.vx = clamp(b.vx, -unit * 12, unit * 12)
          b.vy = clamp(b.vy, -unit * 12, unit * 9)
        }
      },
      { signal },
    )
    addEventListener('pointercancel', () => void (held = null), { signal })
    room.addEventListener(
      'pointerleave',
      () => {
        last = null
        moved = 0
        lean.toX = lean.toY = 0.5
      },
      { signal },
    )
  }

  // ---- choosing ---------------------------------------------------------------------------------

  /** The lamps blink. */
  const blink = () =>
    void (
      calm ||
      lamps.animate(
        [0, 0.45, 0, 0.25, 0].map((opacity) => ({ opacity })),
        { duration: 300 },
      )
    )

  /** The wall goes over in one dry-brush stroke: the page painted it already, the old coat still lies under
   * the stroke. */
  let coat = getComputedStyle(paint).backgroundColor
  let under: HTMLElement | null = null
  function stroke() {
    const before = coat
    coat = getComputedStyle(paint).backgroundColor
    if (calm || !seen.inView) return
    under?.remove()
    const old = paint.cloneNode() as HTMLElement
    under = old
    old.dataset.old = ''
    old.style.backgroundColor = before
    paint.before(old)
    const timing = { duration: 620, easing: 'cubic-bezier(0.5, 0, 0.2, 1)' }
    const wipe = room.dataset.sport
      ? paint.animate({ maskPosition: [BARE, PAINTED] }, timing)
      : old.animate({ maskPosition: [PAINTED, BARE] }, { ...timing, fill: 'forwards' })
    wipe.onfinish = () => old.remove()
  }

  /** The sport's ball comes right up to the eye, then drops on the bench. It stays clear of the lead text. */
  function fly(sport: FinderSport) {
    const ball = new Image()
    ball.src = closePicture(sport)
    ball.alt = ''
    ball.className = 'lp-close'
    const [w, h] = [room.clientWidth, room.clientHeight]
    const from = space.words ? space.words.right * stage.u + stage.x : 0
    const size = Math.min(space.words ? h * 1.25 : w * 1.5, 1100)
    const x = space.words ? Math.max(w * 0.56 - size / 2, from + 16) : w / 2 - size / 2
    ball.style.width = ball.style.height = `${size}px`
    room.append(ball)
    const go = () =>
      (ball.animate(
        [
          {
            transform: `translate(${x + w * 0.34}px, ${-size * 0.4}px) rotate(-120deg) scale(0.1)`,
            easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)',
          },
          {
            transform: `translate(${x}px, ${h * 0.5 - size / 2}px) rotate(10deg) scale(1)`,
            offset: 0.58,
            easing: 'cubic-bezier(0.3, 0.2, 0.8, 0.6)',
          },
          {
            transform: `translate(${x + w * (space.words ? 0.1 : -0.2)}px, ${h * 1.05}px) rotate(70deg) scale(1.25)`,
          },
        ],
        { duration: 780 },
      ).onfinish = () => ball.remove())
    // A picture that comes too late is left out.
    const late = setTimeout(() => ball.remove(), 600)
    ball.decode().then(
      () => {
        clearTimeout(late)
        if (ball.isConnected) go()
      },
      () => ball.remove(),
    )
    after(420, () => shirts.forEach((s, i) => void (s.speed += away(i) * between(0.9, 1.5))))
  }

  function sport(id: FinderSport | null) {
    stroke()
    if (calm) clear()
    else kickOut()
    if (!id) return opening()
    if (!calm && seen.inView) fly(id)
    const mine = round
    for (const { f, size, wait } of CHOSEN[tall() ? 'tall' : 'wide']) {
      const { unit, floor } = space
      if (calm) {
        void add(makeBall(id, unit, { x: across(f), y: floor }, size)).then(still)
        continue
      }
      after(wait + 430, () => {
        if (mine !== round) return
        void add(
          makeBall(
            id,
            unit,
            {
              x: across(f) + between(-20, 20),
              y: -unit * 0.8,
              vx: between(-1, 1) * unit * 0.8,
              vy: unit * 2,
              spin: between(-5, 5),
            },
            size,
          ),
        )
      })
    }
    shirts.forEach((s, i) => void (s.speed += (i % 2 ? -1 : 1) * between(0.5, 0.9)))
    blink()
  }

  // ---- a frame ------------------------------------------------------------------------------------

  function landed(b: Ball) {
    const { unit } = space
    if (Math.abs(b.vy) < unit * 2.4) return
    shirts.forEach((s, i) => {
      const x = hook(i)[0]
      if (Math.abs(x - b.x) < unit * 1.3) s.speed += (x > b.x ? -1 : 1) * 0.7 * (b.r / unit)
    })
  }
  let owed = 0
  function frame(now: number, dt: number) {
    const { unit } = space
    for (owed += dt; owed > TICK; owed -= TICK) {
      stepBalls(balls, space, TICK, held, landed)
      // A cloth on a hook: a pendulum with a soft spring.
      for (const s of shirts) {
        s.speed += (-s.angle * 42 - s.speed * 1.5) * TICK
        s.angle += s.speed * TICK
        s.slideSpeed += (-s.slide * 70 - s.slideSpeed * 13) * TICK
        s.slide += s.slideSpeed * TICK
        s.speed -= s.slideSpeed * TICK * 0.012
      }
    }
    for (const b of [...balls])
      if (b.out && (b.x < space.left - b.r * 3 || b.x > space.right + b.r * 3)) remove(b)

    lean.x += (lean.toX - lean.x) * dt * 5
    lean.y += (lean.toY - lean.y) * dt * 5
    if (now - moved > 2600) {
      const [x, y] = hook(WAITING)
      glow.toX = x + Math.sin(now / 2300) * unit * 0.35
      glow.toY = y + unit * 0.9
    }
    glow.x += (glow.toX - glow.x) * Math.min(1, dt * 7)
    glow.y += (glow.toY - glow.y) * Math.min(1, dt * 7)
    dark.style.transform = `translate(${(glow.x * stage.u).toFixed(1)}px, ${(glow.y * stage.u).toFixed(1)}px)`
    const [mx, my] = [lean.x - 0.5, lean.y - 0.5]
    back.style.transform = `translate(${(-mx * 14).toFixed(2)}px, ${(-my * 6).toFixed(2)}px) scale(1.015)`
    shirts.forEach((s, i) => {
      const [cx, cy] = art().shirts[i]!.chest
      const near = Math.exp(-(((cx - glow.x) / unit) ** 2 + ((cy - glow.y) / unit) ** 2) / 5)
      const light = i === WAITING ? 0.92 + near * 0.2 : 0.68 + near * 0.5
      const breath = Math.sin(now / 1500 + hook(i)[0]) * 0.006
      s.el.style.transform = `translate(${s.slide * stage.u - mx * 24}px, ${-my * 9}px) rotate(${s.angle + breath}rad) skewX(${clamp(s.speed * -3, -7, 7)}deg)`
      dims[i]!.style.opacity = (1 - Math.min(1, light)).toFixed(2)
    })
    for (const b of balls) {
      const far = Math.hypot(b.x - glow.x, (b.y - glow.y) * 0.8) / unit
      draw(b, Math.min(1, 0.72 + 0.5 * Math.exp((-far * far) / 5)))
    }
  }

  /** What the page shows now: the chosen sport's balls, or some of each. */
  function begin(drop: boolean) {
    const said = room.dataset.sport as FinderSport | undefined
    if (!said || !(said in KINDS)) return opening()
    const { unit, floor } = space
    for (const { f, size } of CHOSEN[tall() ? 'tall' : 'wide'])
      void add(makeBall(said, unit, { x: across(f), y: drop ? -unit * 0.8 : floor }, size)).then(
        () => calm && still(),
      )
  }

  measure()
  home()
  shirts.forEach((s, i) => void (s.speed = i === WAITING ? 1.3 : between(-0.6, 0.6)))
  const seen = whileSeen(room, signal, calm ? null : frame)
  begin(!calm)
  // Also when the text grows or a font arrives: the words are part of the room.
  const sizes = new ResizeObserver(measure)
  sizes.observe(room)
  sizes.observe(lead)
  form.addEventListener(
    'change',
    () => {
      clear()
      measure()
      home()
      begin(false)
    },
    { signal },
  )

  return {
    sport,
    day() {
      if (calm) return
      shirts.forEach((s, i) => {
        if (i === WAITING) return void (s.speed += 0.7)
        s.slide = away(i) * space.unit * 1.5
        s.slideSpeed = 0
        s.el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.1 }, { opacity: 1 }], 280)
      })
      blink()
    },
    nudge() {
      shirts[WAITING]!.speed += 1
      blink()
    },
    search(go) {
      if (calm) return go()
      shirts[WAITING]!.speed += 2.2
      for (const b of balls) b.vy = -space.unit * between(4, 7)
      after(260, go)
    },
    stop() {
      end.abort()
      sizes.disconnect()
      round += 1
      for (const timer of timers) clearTimeout(timer)
      for (const b of [...balls]) remove(b)
      under?.remove()
      room.querySelectorAll('.lp-close').forEach((el) => el.remove())
    },
  }
}
