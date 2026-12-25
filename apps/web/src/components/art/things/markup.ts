/*
 * The things of amateur sport, as markup in the figures' style: flat, cut, two tones. Classes take
 * their colours from styles/art.css. What a hand holds has the grip at 0 0 and runs down the forearm
 * (+y); everything else stands on y = 0.
 */

const { cos, sin, PI } = Math
export const polar = (a: number, r: number) =>
  `${(cos(a) * r).toFixed(1)} ${(sin(a) * r).toFixed(1)}`
export const FIVE = [0, 1, 2, 3, 4].map((i) => -PI / 2 + i * PI * 0.4)
export const p = (c: string, d: string) => `<path class="${c}" d="${d}"/>`
export const ring = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`

export const NET = (x0: number, x1: number, y0: number, y1: number, step = 11) => {
  let d = ''
  for (let x = x0; x <= x1 + 0.1; x += step) d += `M${x.toFixed(0)} ${y0}V${y1}`
  for (let y = y0; y <= y1 + 0.1; y += step) d += `M${x0} ${y.toFixed(0)}H${x1}`
  return d
}
