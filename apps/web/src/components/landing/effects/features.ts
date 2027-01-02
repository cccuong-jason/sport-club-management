import { clamp } from './stage'
import { onScroll, SCENES } from './scroll'

/*
 * Four doors (ADR 0081): each rests open for a while, then hands over to the next. `--w` says how far one is
 * open; what it does is in styles/landing/features.css, and no text changes its lines with it.
 */

/** How long the last one rests, as a share of one door's way. */
const LAST_REST = 0.55

/** Which door is open at a part of the way, 0 to 1: 1.5 is half-way from the second to the third. */
export function openAt(part: number, doors: number): number {
  const way = clamp(part, 0, 1) * (doors - 1 + LAST_REST)
  const door = Math.min(doors - 1, Math.floor(way))
  const over = clamp((way - door - 0.5) / 0.5, 0, 1)
  return Math.min(doors - 1, door + over * over * (3 - 2 * over))
}

/** The part of the way where a door has just come to rest. */
export const restOf = (door: number, doors: number) => (door + 0.22) / (doors - 1 + LAST_REST)

export function startFeatures(section: HTMLElement): { stop(): void } {
  const end = new AbortController()
  const { signal } = end
  const scenes = matchMedia(SCENES)
  const doors = [...section.querySelectorAll<HTMLElement>('[data-door]')]
  const more = doors.map((d) => d.querySelector<HTMLElement>('.lp-more')!)
  const names = doors.map((d) => d.querySelector<HTMLAnchorElement>('h3 a')!)
  const list = section.querySelector('ul')!
  /** The things' size in a closed door, as a share of the open one: both follow the window. */
  const measure = () => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const closed = (list.clientWidth - 3 * 0.875 * rem) / 6.7
    const open = list.clientHeight - 17.75 * rem
    section.style.setProperty('--small', clamp((0.96 * closed) / open, 0.3, 1.6).toFixed(3))
  }
  // The last screen of it lies below the sand that is painted over it.
  const way = () => section.offsetHeight - 2 * innerHeight
  const top = () => section.getBoundingClientRect().top + scrollY
  let shown = -1
  // Kept findable where the browser can search it.
  const closed = 'onbeforematch' in window ? 'until-found' : ''

  const open = (at: number) => {
    shown = at
    doors.forEach((door, i) => {
      const w = clamp(1 - Math.abs(at - i), 0, 1)
      door.style.setProperty('--w', w.toFixed(4))
      door.style.setProperty('--before', clamp(i - at, 0, 1).toFixed(4))
      door.toggleAttribute('data-moving', w > 0.01)
      // What is closed is out of the keyboard's way, and the browser's own search still finds it.
      if (w > 0.5) more[i]!.removeAttribute('hidden')
      else more[i]!.setAttribute('hidden', closed)
      names[i]!.setAttribute('aria-expanded', String(w > 0.5))
    })
  }
  const still = () => {
    shown = -1
    doors.forEach((door, i) => {
      door.style.removeProperty('--w')
      door.style.removeProperty('--before')
      more[i]!.removeAttribute('hidden')
      names[i]!.removeAttribute('aria-expanded')
    })
  }
  const draw = () => {
    if (!scenes.matches) return
    const part = -section.getBoundingClientRect().top / way()
    if (part < -0.6 || part > 1.6) return
    const at = openAt(part, doors.length)
    if (Math.abs(at - shown) > 0.0005) open(at)
  }
  const go = (i: number, behavior: ScrollBehavior) =>
    scrollTo({ top: top() + way() * restOf(i, doors.length), behavior })

  names.forEach((name, i) =>
    name.addEventListener(
      'click',
      (e) => {
        if (!scenes.matches) return
        e.preventDefault()
        go(i, 'smooth')
      },
      { signal },
    ),
  )
  more.forEach((text, i) =>
    text.addEventListener('beforematch', () => go(i, 'instant'), { signal }),
  )
  measure()
  addEventListener('resize', measure, { passive: true, signal })
  const wake = onScroll(signal, draw)
  scenes.addEventListener('change', () => (scenes.matches ? wake() : still()), { signal })
  return {
    stop() {
      end.abort()
      still()
    },
  }
}
