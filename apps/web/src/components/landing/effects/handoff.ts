import { FINDER_SPORTS, type FinderSport } from '@/lib/finder'
import { ballPicture } from '../art'
import { stripFile, type StripId } from './handoff-art'
import {
  COLOURS,
  drawHandoff,
  momentOf,
  SPORTS,
  STILL,
  turnStarts,
  type Palette,
  type Scene,
} from './handoff-scene'
import { whileSeen } from './stage'

/*
 * The clock of "handoff" (ADR 0084): what is drawn is in handoff-scene.ts. It starts when a third of the section is seen,
 * stands still out of view, in a hidden tab and when it is stopped, and waits for a strip that has not come yet.
 */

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
  const canvas = document.createElement('canvas')
  const c = canvas.getContext('2d')
  if (!c) return { stop() {} }
  canvas.setAttribute('aria-hidden', 'true')
  const end = new AbortController()
  const { signal } = end

  const texts = (of: string) => [...section.querySelectorAll(of)].map((el) => el.textContent ?? '')
  const { tally, all, sports } = section.dataset as Record<string, string>
  const names = sports!.split('|')
  const scene: Scene = {
    c,
    W: 0,
    H: 0,
    title: { right: 0, bottom: 0 },
    lead: { right: 0, bottom: 0 },
    text: 1,
    calm,
    font: getComputedStyle(title).fontFamily,
    colours: paletteOf(section),
    words: {
      jobs: texts('.lp-pairs b'),
      results: texts('.lp-pairs span'),
      tally: tally!,
      all: all!,
      sports: Object.fromEntries(FINDER_SPORTS.map((id, i) => [id, names[i]!])) as Record<
        FinderSport,
        string
      >,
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
    const { turn, light } = momentOf(t)
    section.dataset.scene = turn < 0 ? 'jobs' : 'play'
    section.dataset.words = light ? 'light' : 'dark'
  }
  const measure = () => {
    scene.W = section.clientWidth
    scene.H = section.clientHeight
    const box = section.getBoundingClientRect()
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
      for (const { id, ball } of SPORTS) {
        await Promise.all([
          strip(id),
          // Table tennis' picture is its bat; the ball is a dot.
          ball &&
            id !== 'table_tennis' &&
            picture(ballPicture(id)).then((p) => (scene.balls[id] = p)),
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
  const clock = whileSeen(
    section,
    signal,
    calm
      ? null
      : (_, dt) => {
          if (!live || !started || stopped) return
          if (!asked && t > SPORTS_FROM) void askSports()
          // The next court waits for its player.
          const turn = momentOf(t).turn
          const next = turnStarts(turn + 1)
          const limit = turn + 1 < SPORTS.length && turn + 1 >= ready ? next - 0.001 : Infinity
          t = Math.min(limit, t + dt)
          paint()
        },
    () => (started = true),
  )
  button.addEventListener(
    'click',
    () => {
      stopped = !stopped
      button.setAttribute('aria-pressed', String(stopped))
      clock.hold(stopped)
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
      section.prepend(canvas)
      section.dataset.live = calm ? 'still' : 'moving'
      live = true
      button.hidden = calm
      sizes.observe(section)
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
    },
  }
}
