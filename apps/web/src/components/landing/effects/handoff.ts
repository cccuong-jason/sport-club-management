import { ballPicture } from '../art'
import { stripFile, type StripId } from './handoff-art'
import {
  COLOURS,
  DONE,
  drawHandoff,
  EACH,
  FIRST,
  momentOf,
  PLAY,
  sportAt,
  SPORTS,
  STILL,
  turnStarts,
  WIPE,
  type Palette,
  type Scene,
} from './handoff-scene'
import { SCENES } from './scroll'
import { clamp, whileSeen } from './stage'

/*
 * The time of "handoff" (ADR 0084): what is drawn is in handoff-scene.ts. The section is held, and the scroll carries the
 * five boxes over, there and back. When all are across, a clock plays the sports: it stands still out of view, in a
 * hidden tab and when it is stopped, and waits for a strip that has not come yet. Where a window is too low for a held
 * section, the clock moves the boxes as well.
 */

/** The share of the way that carries the boxes; on the rest of it the sports are played. */
const CARRY = 0.8

/** The sports' pictures are asked for when the first box has moved. */
const SPORTS_FROM = 2.75

async function picture(src: string) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

/** The tokens as a canvas takes them: what the browser makes of each. */
function paletteOf(section: HTMLElement) {
  const probe = section.appendChild(document.createElement('i'))
  const colours = COLOURS.map((id) => {
    probe.style.color = `hsl(var(--flat-${id}))`
    return [id, getComputedStyle(probe).color]
  })
  probe.remove()
  return Object.fromEntries(colours) as Palette
}

export function startHandoff(section: HTMLElement, calm: boolean): { stop(): void } {
  const title = section.querySelector<HTMLElement>('h2')!
  const lead = section.querySelector<HTMLElement>('.lp-lead')!
  const then = section.querySelector<HTMLElement>('.lp-then')!
  const button = section.querySelector<HTMLButtonElement>('.lp-stop')!
  const reel = section.querySelector<HTMLElement>('.lp-reel')!
  const canvas = document.createElement('canvas')
  const c = canvas.getContext('2d')
  if (!c) return { stop() {} }
  canvas.setAttribute('aria-hidden', 'true')
  const end = new AbortController()
  const { signal } = end

  const texts = (of: string) => [...section.querySelectorAll(of)].map((el) => el.textContent ?? '')
  const { tally, all } = section.dataset as Record<string, string>
  const scene: Scene = {
    c,
    W: 0,
    H: 0,
    title: { right: 0, bottom: 0 },
    lead: { right: 0, bottom: 0 },
    text: 1,
    calm,
    first: 0,
    way: 1,
    font: getComputedStyle(title).fontFamily,
    colours: paletteOf(section),
    words: {
      jobs: texts('.lp-pairs b'),
      results: texts('.lp-pairs span'),
      tally: tally!,
      all: all!,
    },
    strips: {},
    balls: {},
  }

  let t = calm ? STILL : 0
  let live = false
  let scale = 1
  const paint = () => {
    if (!live) return
    c.setTransform(scale, 0, 0, scale, 0, 0)
    drawHandoff(scene, t)
    const { done, turn, light } = momentOf(t, scene.first)
    section.dataset.scene = turn < 0 ? 'jobs' : 'play'
    section.dataset.done = String(done)
    section.dataset.words = light ? 'light' : 'dark'
  }
  const measure = () => {
    scene.W = reel.clientWidth
    scene.H = reel.clientHeight
    const box = reel.getBoundingClientRect()
    const words = document.createRange()
    const ends = (...all: HTMLElement[]) => {
      const lines = all.map((el) => {
        words.selectNodeContents(el)
        return words.getBoundingClientRect()
      })
      return {
        right: Math.max(...lines.map((l) => l.right)) - box.left,
        bottom: Math.max(...lines.map((l) => l.bottom)) - box.top,
      }
    }
    scene.title = ends(title, ...(calm ? [then] : []))
    scene.lead = ends(lead)
    scene.text = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16
    scale = Math.min(2, devicePixelRatio || 1)
    canvas.width = Math.round(scene.W * scale)
    canvas.height = Math.round(scene.H * scale)
    paint()
  }
  const sizes = new ResizeObserver(measure)

  /* ---- pictures ---- */
  /** How many sports have come, in their order. */
  let ready = 0
  const strip = async (id: StripId) => (scene.strips[id] = await picture(stripFile(id)))
  let asked = false
  const askSports = async () => {
    asked = true
    try {
      for (const { id } of SPORTS) {
        await Promise.all([
          strip(id),
          // Table tennis' is its bat; its ball is a dot.
          id === 'table_tennis'
            ? null
            : picture(ballPicture(id)).then((p) => (scene.balls[id] = p)),
        ])
        if (signal.aborted) return
        ready++
      }
    } catch {
      // The boxes stay done; what did come is played.
    }
  }

  /* ---- time ---- */
  let started = false
  let stopped = false
  const held = matchMedia(SCENES)
  /** The next moment while the scroll carries the boxes; null: they are across and the clock goes on. */
  const carried = (dt: number) => {
    const box = section.getBoundingClientRect()
    const way = clamp(-box.top / Math.max(1, box.height - reel.offsetHeight), 0, 1)
    scene.way = way
    const to = FIRST - 0.05 + clamp(way / CARRY, 0, 1) * (DONE - FIRST + 0.05)
    if (to >= DONE && t >= DONE) return null
    if (t > PLAY) {
      // Back up: the court that is there goes as the first one came.
      const { turn } = momentOf(t, scene.first)
      scene.first = sportAt(turn, scene.first)
      t = Math.min(t - turn * EACH, PLAY + WIPE)
    }
    if (t > DONE) return Math.max(DONE, t - dt * 3)
    const next = t + (to - t) * (1 - Math.exp(-dt * 18))
    return Math.abs(to - next) < 0.004 ? to : next
  }
  let drawn = ''
  whileSeen(
    reel,
    signal,
    calm
      ? null
      : (_, dt) => {
          if (!live || !started) return
          if (!asked && t > SPORTS_FROM) void askSports()
          // The next court waits for its player.
          const { turn } = momentOf(t, scene.first)
          const waits = sportAt(turn + 1, scene.first) >= ready
          const limit = waits ? turnStarts(turn + 1) - 0.001 : Infinity
          const moved = held.matches ? carried(dt) : null
          // Stopped, what the scroll does still goes on.
          if (moved === null && stopped && (turn >= 0 || !held.matches)) return
          t = moved ?? Math.min(limit, t + dt)
          const now = `${t} ${scene.way}`
          if (now === drawn) return
          drawn = now
          paint()
        },
    () => (started = true),
  )
  button.addEventListener(
    'click',
    () => {
      stopped = !stopped
      button.setAttribute('aria-pressed', String(stopped))
    },
    { signal },
  )

  void Promise.all([
    calm ? null : strip('hug'),
    strip('free'),
    // The list ends in faces of the system, and one that this machine lacks is an error: no reason to stay away.
    document.fonts.load(`800 40px ${scene.font}`, scene.words.jobs.join('')).catch(() => null),
  ])
    .then(() => {
      if (signal.aborted) return
      reel.prepend(canvas)
      section.dataset.live = calm ? 'still' : 'moving'
      live = true
      button.hidden = calm
      sizes.observe(reel)
      measure()
    })
    .catch(() => {})

  return {
    stop() {
      end.abort()
      sizes.disconnect()
      canvas.remove()
      button.hidden = true
      delete section.dataset.live
      delete section.dataset.scene
      delete section.dataset.words
      delete section.dataset.done
    },
  }
}
