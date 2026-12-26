import { figure, shadowOf, type Joints, type Options, type Part, type Person } from './body'
import type { Pose } from './pose'

/*
 * A picture is a list of layers, each a function of seconds. The server prints one moment of it;
 * play.ts moves the same shapes by index.
 */

export type Frame = { parts: Part[]; joints?: Joints }
export type Layer = {
  /** Where the person's hands, feet and head were in the last drawing; for a ball drawn after. */
  last?: { joints?: Joints }
  /** Classes of the group: a person's kit, skin and shoes. */
  c?: string
  /** Where the group stands; it never changes. */
  at?: string
  draw: (c: number, t: number) => Frame
}
export type Picture = {
  /** x, y, width, height. */
  view: readonly [number, number, number, number]
  layers: Layer[]
  seconds: number
  /** The moment the still picture shows. */
  poster: number
  /** Goes on for as long as it is watched (a wait, a run); everything else ends in calm. */
  loop?: boolean
  /** It goes once and stays at this second: a thing that is done stays done. */
  stays?: number
}

export const classesOf = (p: Person) =>
  [
    'who',
    `kit-${p.kit}`,
    `skin-${p.skin}`,
    p.below && `below-${p.below}`,
    p.shoe && `shoe-${p.shoe}`,
  ]
    .filter(Boolean)
    .join(' ')

export type Actor = {
  who: Person
  x?: number
  y?: number
  flip?: boolean
  scale?: number
  pose: (c: number, t: number) => Pose
  held?: Options['held']
  /** Moves across the ground. */
  go?: (c: number) => number
  open?: Options['open']
  noShadow?: boolean
}
export type Acting = Layer & {
  last: { joints?: Joints }
  scene: (p: readonly [number, number], c: number) => [number, number]
}

/** A person as a layer. `joints` are in the layer's own units; `toScene` maps them. */
export function actor(a: Actor): Acting {
  const s = a.who.tall * (a.scale ?? 1)
  const { x = 0, y = 0, flip = false } = a
  const dx = (c: number) => a.go?.(c) ?? 0
  const last: { joints?: Joints } = {}
  return {
    last,
    c: classesOf(a.who),
    at: `translate(${x} ${y}) scale(${flip ? -s : s} ${s})`,
    scene: ([px, py], c) => [x + (flip ? -s : s) * (px + dx(c)), y + s * py],
    draw: (c, t) => {
      const q = a.pose(c, t)
      const { parts, joints, lift } = figure(a.who, q, t, { held: a.held, flip, open: a.open })
      last.joints = joints
      const move = `translate(${dx(c).toFixed(1)} ${lift.toFixed(1)})`
      return {
        joints,
        parts: [
          {
            c: 'a-shadow',
            d: 'M-1 0a1 1 0 1 1 2 0a1 1 0 1 1 -2 0Z',
            t: `translate(${dx(c).toFixed(1)}) ${shadowOf(q, a.who.chair)}`,
            o: a.noShadow ? 0 : undefined,
          },
          ...parts.map((p) => ({ ...p, t: p.t ? `${move} ${p.t}` : move })),
        ],
      }
    },
  }
}

/** Fixed markup, or markup that moves as one. */
export const still = (g: string, at?: string): Layer => ({ at, draw: () => ({ parts: [{ g }] }) })
export const moving = (
  g: string,
  to: (c: number, t: number) => { t: string; o?: number },
): Layer => ({
  draw: (c, t) => ({ parts: [{ g, ...to(c, t) }] }),
})

const tag = (p: Part) => {
  const t = p.t ? ` transform="${p.t}"` : ''
  const o = p.o === undefined ? '' : ` opacity="${p.o}"`
  return p.g !== undefined ? `<g${t}${o}>${p.g}</g>` : `<path class="${p.c}" d="${p.d}"${t}${o}/>`
}

export const markup = (pic: Picture, c = pic.poster): string =>
  pic.layers
    .map(
      (l) =>
        `<g data-l${l.c ? ` class="${l.c}"` : ''}${l.at ? ` transform="${l.at}"` : ''}>${l.draw(c, c).parts.map(tag).join('')}</g>`,
    )
    .join('')

export const svg = (
  pic: Picture,
  { className = '', at }: { className?: string; at?: number } = {},
) =>
  `<svg class="art ${className}" aria-hidden="true" viewBox="${pic.view.join(' ')}" width="${pic.view[2]}" height="${pic.view[3]}">${markup(pic, at)}</svg>`

/** A picture inside another one, on a clock of its own. */
export const put = (pic: Picture, x: number, y: number, k = 1, after = 0): Layer[] =>
  pic.layers.map((l) => ({
    ...l,
    at: `translate(${x} ${y}) scale(${k})${l.at ? ` ${l.at}` : ''}`,
    draw: (c, t) => {
      const own = c + after
      return l.draw(pic.loop ? own % pic.seconds : Math.min(own, pic.seconds), t)
    },
  }))
