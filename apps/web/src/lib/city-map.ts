import type { Point } from './distance'

/*
 * The landing's drawn city (ADR 0063): which part of it is shown and where balls, times, names and
 * the kit stand, so that nothing covers anything. Pure: the server lays out the first map and the
 * browser every next one. Lengths are pixels of a map on a phone; a larger one only has more room.
 */

export const MAP_W = 390
export const MAP_H = 306

type CityBox = {
  box: { n: number; s: number; w: number; e: number }
  width: number
  height: number
}

/** A window on the drawing, in its units. */
export type Frame = { x: number; y: number; w: number; h: number }

const onDrawing = ({ box, width, height }: CityBox, p: Point) => ({
  x: ((p.lng - box.w) / (box.e - box.w)) * width,
  y: ((box.n - p.lat) / (box.n - box.s)) * height,
})

/** 12 km across at least: closer, and nobody would know where they are. Without a game, the city. */
const MIN_W = 240
const EMPTY_W = 380
/** Room for the kit above the games, and for a time under them. */
const PAD = { x: 0.13, top: 0.3, bottom: 0.15 }

/** The window that holds every point, as close as it can be. */
export function frameOf(city: CityBox, points: readonly Point[], empty = false): Frame {
  const at = points
    .map((p) => onDrawing(city, p))
    .filter((p) => p.x >= 0 && p.y >= 0 && p.x <= city.width && p.y <= city.height)
  const all = at.length ? at : [{ x: city.width / 2, y: city.height / 2 }]
  const xs = all.map((p) => p.x)
  const ys = all.map((p) => p.y)
  const [left, right] = [Math.min(...xs), Math.max(...xs)]
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)]
  const ratio = MAP_W / MAP_H
  const w = Math.min(
    Math.max(
      empty ? EMPTY_W : MIN_W,
      (right - left) / (1 - 2 * PAD.x),
      ((bottom - top) / (1 - PAD.top - PAD.bottom)) * ratio,
    ),
    city.width,
    city.height * ratio,
  )
  const h = w / ratio
  const within = (v: number, max: number) => Math.min(Math.max(0, v), Math.max(0, max))
  return {
    x: within((left + right) / 2 - w / 2, city.width - w),
    y: within(
      top + (bottom - top) / 2 - h * (PAD.top + (1 - PAD.top - PAD.bottom) / 2),
      city.height - h,
    ),
    w,
    h,
  }
}

type Rect = { x: number; y: number; w: number; h: number }
const hit = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export type MapGame = { id: string; sport: string; at: Point; area: string | null }
export type Pin = {
  /** The games here, the first is the one it stands for. */
  ids: string[]
  /** Up to three different balls. */
  sports: string[]
  x: number
  y: number
}
export type Layout = {
  pins: Pin[]
  /** The answer's ball, with its time above or under it. */
  best: (Pin & { above: boolean }) | null
  /** Where the kit's feet are, how tall it is and which way it came from. */
  kit: { x: number; y: number; h: number }
  names: { id: string; x: number; y: number }[]
  me: { x: number; y: number } | null
}

/** Balls nearer than this become one group: each keeps a finger's room. */
const APART = 40
/** "Where do you play?", while the map has no answer. */
const ASK: Rect = { x: 0, y: 24, w: 200, h: 92 }
const NAMES_SHOWN = 5

export function layoutMap({
  city,
  frame,
  games,
  best,
  areas,
  chosen,
  me,
}: {
  city: CityBox
  frame: Frame
  /** On the map, most relevant first. */
  games: readonly MapGame[]
  /** The answer, when it has a place on the map. */
  best: string | null
  areas: readonly (Point & { id: string; label: string })[]
  chosen: string | null
  me: Point | null
}): Layout {
  const place = (p: Point) => {
    const d = onDrawing(city, p)
    return { x: ((d.x - frame.x) / frame.w) * MAP_W, y: ((d.y - frame.y) / frame.h) * MAP_H }
  }
  const visible = (p: { x: number; y: number }, by = 0) =>
    p.x >= by && p.y >= by && p.x <= MAP_W - by && p.y <= MAP_H - by

  const answer = games.find((g) => g.id === best)
  const groups: Pin[] = []
  for (const g of answer ? [answer, ...games.filter((x) => x !== answer)] : games) {
    const p = place(g.at)
    if (!visible(p, 8)) continue
    const near = groups.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < APART)
    if (!near) {
      groups.push({ ids: [g.id], sports: [g.sport], ...p })
      continue
    }
    near.ids.push(g.id)
    if (!near.sports.includes(g.sport) && near.sports.length < 3) near.sports.push(g.sport)
  }
  const top = answer && groups[0]?.ids[0] === answer.id ? groups[0]! : null
  const pins = top ? groups.slice(1) : groups

  // Few games: the kit is the picture.
  const h = groups.length <= 3 ? 168 : 132
  const home = areas.find((a) => a.id === chosen)
  const waits = home ? place(home) : { x: MAP_W * 0.62, y: MAP_H * 0.72 }
  const ballRect = (p: Pin): Rect => ({
    x: p.x - 18 - (p.sports.length - 1) * 7,
    y: p.y - 18,
    w: 36 + (p.sports.length - 1) * 14,
    h: 36,
  })
  const within = (x: number, y: number) => ({
    x: Math.min(Math.max(x, h * 0.25), MAP_W - h * 0.25),
    y: Math.min(Math.max(y, h + 2), MAP_H - 24),
    h,
  })
  const body = (k: { x: number; y: number }): Rect => ({
    x: k.x - h * 0.24,
    y: k.y - h,
    w: h * 0.48,
    h: h + 4,
  })
  // Beside the answer, on the side where it hides the fewest balls and never the answer's own.
  const beside = 22 + h * 0.24 + ((top?.sports.length ?? 1) - 1) * 7
  const spots = top
    ? [1, -1].flatMap((side) =>
        [16, 44, -12].map((down) => within(top.x + side * beside, top.y + down)),
      )
    : [within(waits.x, waits.y + 24)]
  const hides = (k: { x: number; y: number }) =>
    pins.filter((p) => hit(ballRect(p), body(k))).length +
    (top && hit(ballRect(top), body(k)) ? 9 : 0)
  const kit = spots.reduce((least, k) => (hides(k) < hides(least) ? k : least))

  const taken: Rect[] = [body(kit)]
  if (!answer && !chosen) taken.push(ASK)
  for (const p of pins) taken.push(ballRect(p))
  let answered: Layout['best'] = null
  if (top) {
    const time = (y: number): Rect => ({ x: top.x - 32, y, w: 64, h: 26 })
    const [under, over] = [time(top.y + 20), time(top.y - 48)]
    const bad = (r: Rect) => r.y < 0 || r.y + r.h > MAP_H || taken.some((o) => hit(o, r))
    const above = bad(under) && !bad(over)
    answered = { ...top, above }
    taken.push({ x: top.x - 24, y: top.y - 24, w: 48, h: 48 }, above ? over : under)
  }
  const mine = me && place(me)
  if (mine && visible(mine)) taken.push({ x: mine.x - 12, y: mine.y - 12, w: 24, h: 24 })

  // Names: the chosen area and the ones with games, the answer's first. Only a map without a game
  // names others: there it asks where the visitor plays. One that would cover something moves a
  // little, or is left out.
  const withGames = [...(answer ? [answer] : []), ...games].map((g) => g.area)
  const rank = (a: Point & { id: string }) => {
    if (a.id === chosen) return -1
    if (withGames.includes(a.id)) return withGames.indexOf(a.id)
    const p = place(a)
    return 999 + Math.hypot(p.x - waits.x, p.y - waits.y)
  }
  const names: Layout['names'] = []
  const named = games.length ? areas.filter((a) => rank(a) < 999) : [...areas]
  for (const a of named.sort((p, q) => rank(p) - rank(q))) {
    if (names.length >= NAMES_SHOWN) break
    const w = a.label.length * (a.id === chosen ? 10 : 7) + 8
    const hh = a.id === chosen ? 26 : 20
    // At its centre or under one of its own balls. Only a little off: further, the name would lie on
    // somebody else's area.
    const own = games.filter((g) => g.area === a.id).map((g) => place(g.at))
    const spot = [
      ...[0, 14, -14].map((dy) => ({ x: place(a).x, y: place(a).y + dy })),
      ...[14, -14].map((dx) => ({ x: place(a).x + dx, y: place(a).y })),
      ...own.flatMap((p) => [28, -28, -34].map((dy) => ({ x: p.x, y: p.y + dy }))),
    ].find((c) => {
      const r = { x: c.x - w / 2, y: c.y - hh / 2, w, h: hh }
      return (
        r.x >= 4 &&
        r.y >= 4 &&
        r.x + r.w <= MAP_W - 4 &&
        r.y + r.h <= MAP_H - 4 &&
        !taken.some((o) => hit(o, { ...r, x: r.x - 3, w: w + 6 }))
      )
    })
    if (!spot) continue
    names.push({ id: a.id, ...spot })
    taken.push({ x: spot.x - w / 2, y: spot.y - hh / 2, w, h: hh })
  }
  return { pins, best: answered, kit, names, me: mine && visible(mine) ? mine : null }
}

/** The area whose centre is nearest to a point of the shown map (0 to 1 across and down). */
export function areaAt<A extends Point>(
  city: CityBox,
  frame: Frame,
  areas: readonly A[],
  at: { x: number; y: number },
): A | null {
  const x = frame.x + at.x * frame.w
  const y = frame.y + at.y * frame.h
  let best: A | null = null
  let least = Infinity
  for (const a of areas) {
    const p = onDrawing(city, a)
    const d = Math.hypot(p.x - x, p.y - y)
    if (d < least) [best, least] = [a, d]
  }
  return best
}
