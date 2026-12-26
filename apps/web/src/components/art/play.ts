import type { Part } from './body'
import type { Picture } from './draw'

/*
 * Moves pictures the server drew. One loop for all of them, only while one is on screen, in a
 * visible tab and has something to do: an act goes twice and rests on its still; a loop runs for
 * 14 seconds. Never under reduced motion.
 */

const LOOPS_FOR = 14
type Shape = { el: Element; d?: string; t?: string; o?: number }
type Run = { pic: Picture; shapes: Shape[]; t: number; seen: boolean; end: number }

const runs = new Map<SVGSVGElement, Run>()
let frame = 0
let last = 0
let watcher: IntersectionObserver | undefined
let quiet: MediaQueryList | undefined

function paint(run: Run, c: number) {
  let i = 0
  for (const layer of run.pic.layers)
    for (const p of layer.draw(c, run.t).parts as Part[]) {
      const s = run.shapes[i++]
      if (!s) return
      if (p.d !== undefined && p.d !== s.d) s.el.setAttribute('d', (s.d = p.d))
      if (p.t !== s.t) s.el.setAttribute('transform', (s.t = p.t) ?? '')
      if (p.o !== s.o) s.el.setAttribute('opacity', String((s.o = p.o) ?? 1))
    }
}

const lengthOf = (pic: Picture) =>
  pic.stays !== undefined ? pic.stays - pic.poster : pic.loop ? LOOPS_FOR : pic.seconds * 2
const busy = (r: Run) => r.seen && r.t < r.end
const awake = () => !document.hidden && !quiet?.matches && [...runs.values()].some(busy)

function tick(now: number) {
  frame = 0
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
  last = now
  for (const [svg, run] of runs) {
    if (!svg.isConnected) runs.delete(svg)
    else if (busy(run)) {
      run.t += dt
      if (run.t < 0) continue
      const { seconds, poster, stays } = run.pic
      // Starts from the still and comes back to it, so neither end jumps.
      paint(run, run.t >= run.end ? (stays ?? poster) : (poster + run.t) % seconds)
    }
  }
  if (awake()) frame = requestAnimationFrame(tick)
}
function wake() {
  if (frame || !awake()) return
  last = performance.now()
  frame = requestAnimationFrame(tick)
}

/** Keeps a drawn picture moving until the returned function is called; it begins `after` seconds. */
export function play(svg: SVGSVGElement, pic: Picture, after = 0): () => void {
  if (!watcher) {
    watcher = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const run = runs.get(e.target as SVGSVGElement)
        if (run) run.seen = e.isIntersecting
      }
      wake()
    })
    quiet = matchMedia('(prefers-reduced-motion: reduce)')
    quiet.addEventListener('change', () => {
      if (quiet?.matches) for (const run of runs.values()) paint(run, run.pic.poster)
      else wake()
    })
    document.addEventListener('visibilitychange', wake)
  }
  const run: Run = {
    pic,
    shapes: [...svg.querySelectorAll('[data-l] > *')].map((el) => ({ el })),
    t: -after,
    seen: false,
    end: lengthOf(pic),
  }
  runs.set(svg, run)
  watcher.observe(svg)
  const again = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || run.t < run.end) return
    run.t = 0
    run.end = pic.loop || pic.stays !== undefined ? lengthOf(pic) : pic.seconds
    wake()
  }
  const stage = (svg.closest('[data-stage]') ?? svg) as HTMLElement
  stage.addEventListener('pointerenter', again)
  return () => {
    watcher?.unobserve(svg)
    stage.removeEventListener('pointerenter', again)
    runs.delete(svg)
  }
}
