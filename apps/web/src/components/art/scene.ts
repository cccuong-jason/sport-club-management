import { enact, type Act } from './acting'
import { moving, put, still, type Layer, type Picture } from './draw'
import type { PersonId } from './people'

/*
 * One picture per moment of the app. A scene is a cut panel in a sport's flat colour with a floor,
 * people doing something and things that tell where we are; people may step over its edge. The empty
 * "?" kit is in none of them: it only ever means a place that is still free.
 */

export const FLOOR = 202
export const K = 0.8

export type Wall =
  'pitch' | 'badminton' | 'pickleball' | 'basketball' | 'volleyball' | 'ink' | 'tennis'
export const WALLS: Record<Wall, string> = {
  pitch: '--brand-pitch',
  badminton: '--court-badminton',
  pickleball: '--court-pickleball',
  basketball: '--court-basketball',
  volleyball: '--court-futsal',
  tennis: '--court-tennis',
  ink: '--shorts-navy',
}

/** The wall, a beam of light and the floor; its lower edge rises to the right like a hero's. */
export const panel = (wall: Wall, lines = ''): Layer =>
  still(
    `<g style="--wall:var(${WALLS[wall]})"><path class="wall" d="M12 48L30 30L352 12V172H12Z"/><path class="beam" d="M196 21L268 17L190 172H88Z"/><path class="floor" d="M12 170H352V206L334 222L12 240Z"/><path class="paint" d="M12 170H352${lines}"/></g>`,
  )
export const thing = (it: { m: string }, x: number, k = 1, y = FLOOR) =>
  still(it.m, `translate(${x} ${y}) scale(${k})`)
export const people = (
  act: Act,
  x: number,
  who?: readonly PersonId[],
  { k = K, y = FLOOR, after = 0 } = {},
) => put(enact(act, who), x, y, k, after)

export const GOAL_LINES = 'M60 238L104 170M306 224L262 170'
export const NET_LINES = 'M40 239L96 170M330 222L286 170'

export const scene = (main: Act, layers: Layer[], over: Partial<Picture> = {}): Picture => {
  const { seconds, poster, loop, stays } = enact(main)
  return { view: [0, 0, 364, 250], seconds, poster, loop, stays, layers, ...over }
}

export const rain = (n: number): Layer[] =>
  Array.from({ length: n }, (_, i) => {
    const x = 40 + ((i * 73) % 310)
    const y0 = (i * 47) % 150
    return moving('<path class="rain" d="M0 0L-7 20"/>', (c) => {
      const k = (c / 0.84 + y0 / 150) % 1
      return {
        t: `translate(${(x - k * 50).toFixed(1)} ${(34 + k * 150).toFixed(1)})`,
        o: k < 0.06 || k > 0.94 ? 0 : 1,
      }
    })
  })
