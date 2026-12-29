import { markup } from '../draw'
import { BALLS } from '../things/balls'
import type { Cam, Low, Play, Shape } from './play'

/*
 * One play as markup, the same from the server and from the browser: the edge it opens behind, its
 * court, its people and its ball, each on its own so that what stands still is painted once.
 */

/** The ball's drawing is this many units wide, so that it stays sharp when it comes near. */
export const BALL_BOX = 120
/** Units of the drawing across its box. */
const BALL_VIEW = 40

const camera = (c: Cam | Low) =>
  'at' in c
    ? `--x:${c.at[0]};--y:${c.at[1]};--a:${c.on[0]};--b:${c.on[1]};--w:${c.w};--h:${c.h}`
    : `--x:${c.x};--a:${c.on};--from:${c.from ?? 0}px;--w:${c.w};--h:${c.h}${c.tall ? ';--sky:var(--sky-tall)' : ''}`

/** What holds a play; the page shows the one of its shape (styles/rally.css). */
export const slotClass = (shape: Shape) => `rally-slot ${shape}`

/** Where the ball is, in the play's units; `k` is its size, 1 as drawn. */
export const ballAt = (x: number, y: number, k: number, turn: number) => {
  const of = (v: number) => ((v / BALL_BOX) * 100).toFixed(2)
  return `translate(${of(x)}%,${of(y)}%) rotate(${turn.toFixed(1)}deg) scale(${((k * BALL_VIEW) / BALL_BOX).toFixed(4)})`
}

export function slotMarkup(p: Play, c: number): string {
  const b = p.fly(c)
  const units = 'class="art" viewBox="0 0 100 100"'
  const people = markup({ view: [0, 0, 100, 100], layers: p.layers, seconds: 1, poster: c })
  return (
    `<div class="rally-cut"><div class="rally-in" style="--wall:var(${p.wall});--floor:var(${p.floor})">` +
    `<div class="rally-cam" style="${camera(p.cam)}">` +
    `<svg ${units}>${p.court}</svg><svg ${units}>${people}</svg>` +
    `<svg class="art rally-ball" viewBox="-20 -20 40 40" style="transform:${ballAt(b.at[0], b.at[1], p.size, b.turn)}">${BALLS[p.ball]}</svg>` +
    `</div></div></div>`
  )
}
