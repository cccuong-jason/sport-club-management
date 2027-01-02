import { CITY, TALL } from '../art'
import { sheetOf, turned } from './turning'
import { between, clamp, stageOf, whileSeen } from './stage'

/* The city at night: courts light one by one, their balls hop and turn, windows come and go (ADR 0081). */

export type CityEffects = {
  /** Other courts answer, or they are looked at again. */
  light(): void
  stop(): void
}

type Court = {
  id: string
  spot: HTMLElement
  ground: HTMLElement
  pin: HTMLElement | null
  dim: HTMLElement | null
  /** Radius in pixels, and how wide the ball is: read once, as reading it in a frame would lay the page out again. */
  r: number
  size: number
  /** How lit it is, and how lit it will be. */
  on: number
  to: 0 | 1
  turn: number
  y: number
  vy: number
}

export function startCity(city: HTMLElement, calm: boolean): CityEffects {
  // The page lit its courts already, and a still ball is a picture.
  if (calm) return { light() {}, stop() {} }

  const end = new AbortController()
  const { signal } = end
  const form = matchMedia(TALL)
  const art = () => CITY[form.matches ? 'tall' : 'wide']
  const stage = stageOf(city, () => art().w)
  const plates = city.querySelector<HTMLElement>('[data-plates]')!
  const canvas = city.querySelector('canvas')!
  const pen = canvas.getContext('2d')
  const light = getComputedStyle(canvas).color
  const courts: Court[] = [...city.querySelectorAll<HTMLElement>('[data-pin]')].map((spot) => ({
    id: spot.dataset.pin!,
    spot,
    ground: city.querySelector<HTMLElement>(`[data-court='${spot.dataset.pin}']`)!,
    pin: null,
    dim: null,
    r: 0,
    size: 0,
    on: 0,
    to: 0,
    turn: between(0, 6),
    y: 0,
    vy: 0,
  }))

  let windows: { x: number; y: number; at: number; pace: number }[] = []
  function measure() {
    stage.measure()
    const { w, h, courts: places } = art()
    canvas.width = w
    canvas.height = h
    // Its memory is taken at the first use: now, and not in the frame that first shows the city.
    pen?.clearRect(0, 0, w, h)
    windows = Array.from({ length: form.matches ? 70 : 190 }, () => ({
      x: between(0, w),
      y: between(h * 0.14, h),
      at: between(0, 6.3),
      pace: between(0.6, 2.2),
    }))
    for (const c of courts) {
      c.r = (places[c.id as keyof typeof places]?.r ?? 0) * stage.u
      dress(c)
    }
  }

  /** The still ball gives way to the turning one once that is there. */
  function dress(c: Court) {
    const pin = c.spot.querySelector<HTMLElement>('.lp-pin')
    c.pin = pin
    c.dim = pin?.querySelector<HTMLElement>('.lp-dim') ?? null
    c.size = pin?.offsetWidth ?? 0
    const { sport, lit } = c.spot.dataset
    if (!pin || !sport || lit === undefined || !c.r || !seenOnce) return
    void sheetOf(sport, true).then(
      (src) => {
        if (signal.aborted || c.pin !== pin) return
        const size = (c.size = pin.offsetWidth)
        pin.style.backgroundImage = `url(${src})`
        pin.style.backgroundSize = `${size * 4}px ${size * 4}px`
        pin.dataset.turns = ''
      },
      () => {},
    )
  }

  let timers: ReturnType<typeof setTimeout>[] = []
  let seenOnce = false
  function lightUp() {
    timers.forEach(clearTimeout)
    timers = []
    // Nobody is looking: it starts when the city comes into view.
    if (!seen.inView) return
    seenOnce = true
    for (const c of courts) {
      c.to = 0
      dress(c)
    }
    // A court without a place in this picture waits for nobody.
    const next = courts.filter((c) => c.spot.dataset.lit !== undefined && c.r)
    city.dataset.lighting = ''
    next.forEach((c, i) =>
      timers.push(
        setTimeout(
          () => {
            c.to = 1
            c.vy = -c.r * 8
            if (i === next.length - 1) delete city.dataset.lighting
          },
          350 + i * 260,
        ),
      ),
    )
    if (!next.length) delete city.dataset.lighting
  }

  const lean = { x: 0, y: 0, toX: 0, toY: 0 }
  let near: [number, number] = [-999, -999]
  city.addEventListener(
    'pointermove',
    (e) => {
      const box = city.getBoundingClientRect()
      lean.toX = (e.clientX - box.left) / box.width - 0.5
      lean.toY = (e.clientY - box.top) / box.height - 0.5
      near = stage.at(e)
    },
    { signal, passive: true },
  )
  city.addEventListener(
    'pointerleave',
    () => {
      lean.toX = lean.toY = 0
      near = [-999, -999]
    },
    { signal },
  )
  let held: Court | null = null
  const hold = (e: Event) => {
    const button = (e.target as Element).closest('.lp-pin-hit')
    const over = courts.find((c) => button && c.spot.contains(button)) ?? null
    if (over && over !== held) over.vy = -over.r * 7
    held = over
  }
  city.addEventListener('pointerover', hold, { signal })
  city.addEventListener('focusin', hold, { signal })

  function frame(now: number, dt: number) {
    lean.x += (lean.toX - lean.x) * dt * 4
    lean.y += (lean.toY - lean.y) * dt * 4
    plates.style.transform = `perspective(1600px) rotateX(${-lean.y * 3}deg) rotateY(${lean.x * 4}deg) scale(1.06)`
    courts.forEach((c, i) => {
      if (!c.r || !c.pin) return
      c.on += (c.to - c.on) * Math.min(1, dt * (c.to ? 9 : 4))
      const flick = c.to && c.on < 0.9 && c.on > 0.12 ? (Math.random() > 0.45 ? 1 : 0.35) : 1
      c.ground.style.opacity = (c.on * flick).toFixed(3)
      c.vy += c.r * 26 * dt
      c.y += c.vy * dt
      if (c.y > 0) {
        c.y = 0
        c.vy = Math.abs(c.vy) > c.r * 1.4 ? -c.vy * 0.62 : 0
      }
      const idle = c.on > 0.5 && c.y === 0 ? Math.sin(now / 700 + i) * c.r * 0.05 : 0
      c.turn += dt * (c === held ? 3.4 : c.on * 0.35)
      const { position, rest } = turned(c.turn, c.size)
      if (c.pin.dataset.turns !== undefined) {
        c.pin.style.backgroundPosition = position
        c.dim?.style.setProperty('--frame', position)
      }
      c.spot.style.transform = `translate(${lean.x * 30}px, ${lean.y * 14}px)`
      c.pin.style.transform = `translateY(${c.y + idle}px) rotate(${c.pin.dataset.turns === undefined ? 0 : rest}rad)`
      if (c.dim) c.dim.style.opacity = (0.58 * (1 - c.on)).toFixed(2)
    })
    if (!pen) return
    pen.clearRect(0, 0, canvas.width, canvas.height)
    pen.fillStyle = light
    for (const w of windows) {
      const glow = 0.5 + 0.5 * Math.sin((now / 600) * w.pace + w.at)
      const by = Math.exp(-((w.x - near[0]) ** 2 + (w.y - near[1]) ** 2) / 26_000)
      pen.globalAlpha = clamp(glow * glow * 0.75 + by, 0, 1)
      const size = 1.8 + by * 2.2
      pen.fillRect(w.x, w.y, size, size * 1.3)
    }
  }

  const seen = whileSeen(city, signal, frame, () => lightUp())
  measure()
  const sizes = new ResizeObserver(measure)
  sizes.observe(city)

  return {
    light: lightUp,
    stop() {
      end.abort()
      sizes.disconnect()
      timers.forEach(clearTimeout)
      delete city.dataset.lighting
    },
  }
}
