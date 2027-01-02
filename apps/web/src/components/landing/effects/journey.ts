import { clamp } from './stage'
import { ease, mix, onScroll, SCENES } from './scroll'
import { WAITING_SHIRT } from '../story-art'

/*
 * One shirt looks for its player (ADR 0081): from its hook in the changing room to the card of the game the city
 * shows, and on to the gap in the team. Each place is measured on the page as it is now. The clock in the top bar
 * follows: a picture of the evening, not the time.
 */

type Place = { x: number; y: number; w: number; turn: number }

const START = 18 * 60
const DAY = 24 * 60
const RATIO = WAITING_SHIRT.height / WAITING_SHIRT.width
/** The gap in the team photo, as shares of the squad's width. */
const GAP = { x: 0.515, y: 0.4, w: 0.2025 }

/** Minutes after noon of the evening's story for "19:00": a game in the morning is the next day's. */
export function storyTime(time: string | null): number {
  const [h, m] = (time ?? '19:00').split(':').map(Number)
  const at = h! * 60 + m!
  return at > START ? at : at + DAY
}
export const clock = (minutes: number) => {
  const m = Math.round(minutes) % DAY
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
/** A value between points given by their place on the page. */
export function along(points: readonly (readonly [number, number])[], y: number): number {
  for (let i = 1; i < points.length; i++) {
    const [b, to] = points[i]!
    const [a, from] = points[i - 1]!
    if (y < b) return mix(from, to, clamp((y - a) / (b - a || 1), 0, 1))
  }
  return points.at(-1)![1]
}

export function startJourney(main: HTMLElement): { stop(): void } {
  const end = new AbortController()
  const { signal } = end
  const scenes = matchMedia(SCENES)
  const get = (css: string) => main.querySelector<HTMLElement>(css)
  const room = get('.lp-room')
  const hook = get('.lp-shirt[data-waiting]')
  const city = get('.lp-city')
  const team = get('.lp-team')
  const squad = get('.lp-squad')
  const flash = get('.lp-flash')
  const time = document.querySelector<HTMLElement>('.lp-clock')
  if (!room || !hook || !city || !team || !squad) return { stop() {} }

  const shirt = new Image(WAITING_SHIRT.width, WAITING_SHIRT.height)
  shirt.src = WAITING_SHIRT.src
  shirt.alt = ''
  shirt.className = 'lp-waiting'
  main.append(shirt)

  const onHook = (): Place => {
    const b = hook.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.bottom - (b.width * RATIO) / 2, w: b.width, turn: 0 }
  }
  // Beside the card, where there is room; it follows when another game is chosen.
  const at = { x: 0, y: 0, set: false }
  const atCard = (now: number): Place => {
    const c = city.getBoundingClientRect()
    const card = city.querySelector('.lp-card[data-show]')?.getBoundingClientRect()
    const small = innerWidth < 901
    const w = small ? 74 : 124
    let x = c.width * (small ? 0.5 : 0.66)
    let y = c.height * 0.6
    if (card?.width) {
      const right = card.right + w * 1.15 < innerWidth
      const left = card.left - w * 1.15 > (small ? 0 : innerWidth * 0.37)
      x = right ? card.right + w * 0.56 : left ? card.left - w * 0.56 : card.right - w * 0.6
      y = (right || left ? card.top + card.height / 2 : card.bottom + w * 0.62) - c.top
      x -= c.left
    }
    if (!at.set) Object.assign(at, { x, y, set: true })
    const late = x - at.x
    at.x += late * 0.12
    at.y += (y - at.y) * 0.12
    return {
      x: at.x + c.left,
      y: at.y + c.top + Math.sin(now / 420) * 6,
      w,
      turn: Math.sin(now / 600) * 0.06 + late * 0.0012,
    }
  }
  const inGap = (): Place => {
    const b = squad.getBoundingClientRect()
    return { x: b.left + b.width * GAP.x, y: b.top + b.width * GAP.y, w: b.width * GAP.w, turn: 0 }
  }
  const between = (a: Place, b: Place, k: number, side: number, up: number): Place => {
    const e = ease(k)
    const bow = Math.sin(k * Math.PI)
    return {
      x: mix(a.x, b.x, e) + bow * innerWidth * side,
      y: mix(a.y, b.y, e) - bow * innerHeight * up,
      w: mix(a.w, b.w, e),
      turn: mix(a.turn, b.turn, e) + Math.sin(k * 9) * 0.17 * bow,
    }
  }

  let full = false
  let visits = 0
  const complete = (now: boolean) => {
    if (now === full) return
    full = now
    team.toggleAttribute('data-full', now)
    if (!now) return
    // A man and a woman take turns, here and on the card after the game.
    main.dataset.player = visits++ % 2 ? 'w' : 'm'
    flash?.animate([{ opacity: 0 }, { opacity: 0.6, offset: 0.12 }, { opacity: 0 }], {
      duration: 620,
      easing: 'ease-out',
    })
  }

  const draw = (now: number) => {
    if (!scenes.matches) return false
    const H = innerHeight
    const y = scrollY
    const top = (el: HTMLElement) => el.getBoundingClientRect().top + y
    const cityY = top(city)
    const teamY = top(team)
    // The last screen of it lies below the grass that is painted over it.
    const way = team.offsetHeight - 2 * H
    const leave = H * 0.1
    const arrive = cityY - H * 0.06
    const go = cityY + H * 0.22
    const there = teamY + way * 0.38
    const flying = y > leave && y < there
    room.toggleAttribute('data-away', y > leave)
    let p: Place | null = null
    if (flying) {
      if (y < arrive)
        p = between(
          onHook(),
          atCard(now),
          (y - leave) / (arrive - leave),
          innerWidth < 901 ? -0.1 : -0.14,
          0.06,
        )
      else if (y < go) p = atCard(now)
      else p = between(atCard(now), inGap(), (y - go) / (there - go), 0.1, 0.05)
    }
    shirt.style.opacity = p ? '1' : '0'
    if (p) {
      const scale = p.w / WAITING_SHIRT.width
      // Never under the top bar.
      const high = Math.max(p.y, (innerWidth < 901 ? 66 : 80) + (p.w * RATIO) / 2)
      shirt.style.transform = `translate(${p.x - WAITING_SHIRT.width / 2}px, ${high - WAITING_SHIRT.height / 2}px) rotate(${p.turn}rad) scale(${scale})`
    }
    complete(y >= there)

    if (time) {
      const game = storyTime(team.querySelector('.lp-where')?.textContent?.slice(0, 5) ?? null)
      const after = main.querySelector<HTMLElement>('.lp-after')
      const sports = main.querySelector<HTMLElement>('.lp-sports')
      const points: [number, number][] = [
        [0, START],
        [cityY, START + 15],
        [teamY, game - 5],
        [there, game],
        [teamY + way, game + 20],
      ]
      if (after) points.push([top(after), game + 95], [top(after) + H * 0.4, game + 100])
      // By then it is the next evening.
      if (sports)
        points.push(
          [top(sports) - H * 0.9, game + 100],
          [top(sports) - H * 0.2, (Math.floor((game + 100 - START) / DAY) + 1) * DAY + START],
        )
      const said = clock(along(points, y))
      if (time.textContent !== said) time.textContent = said
    }
    // Beside the card it sways although nobody scrolls.
    return p !== null && y < there
  }
  const wake = onScroll(signal, draw)
  const change = () => {
    time?.toggleAttribute('data-runs', scenes.matches)
    if (scenes.matches) return void wake()
    room.removeAttribute('data-away')
    shirt.style.opacity = '0'
    full = false
    team.removeAttribute('data-full')
  }
  scenes.addEventListener('change', change, { signal })
  change()

  // Light moves only where somebody sees it.
  const beams = new IntersectionObserver((all) =>
    all.forEach((e) => e.target.toggleAttribute('data-seen', e.isIntersecting)),
  )
  main.querySelectorAll('.lp-beams').forEach((b) => beams.observe(b))

  return {
    stop() {
      end.abort()
      beams.disconnect()
      shirt.remove()
      room.removeAttribute('data-away')
      time?.removeAttribute('data-runs')
      delete main.dataset.player
    },
  }
}
