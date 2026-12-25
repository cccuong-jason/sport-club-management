import { perform, type ActId } from './acts'
import { moving, put, still, type Layer, type Picture } from './draw'
import type { PersonId } from './people'
import { clamp } from './pose'
import { BALLS, FOOTBALL, THINGS, type Thing } from './things'

/*
 * One picture per moment of the app. A scene is a cut panel in a sport's flat colour with a floor,
 * people doing something and things that tell where we are; people may step over its edge. The empty
 * "?" kit is in none of them: it only ever means a place that is still free.
 */

const { sin, PI } = Math
const FLOOR = 202
const K = 0.8

type Wall = 'pitch' | 'badminton' | 'pickleball' | 'basketball' | 'volleyball' | 'ink' | 'tennis'
const WALLS: Record<Wall, string> = {
  pitch: '--brand-pitch',
  badminton: '--court-badminton',
  pickleball: '--court-pickleball',
  basketball: '--court-basketball',
  volleyball: '--court-futsal',
  tennis: '--court-tennis',
  ink: '--shorts-navy',
}

/** The wall, a beam of light and the floor; its lower edge rises to the right like a hero's. */
const panel = (wall: Wall, lines = ''): Layer =>
  still(
    `<g style="--wall:var(${WALLS[wall]})"><path class="wall" d="M12 48L30 30L352 12V172H12Z"/><path class="beam" d="M196 21L268 17L190 172H88Z"/><path class="floor" d="M12 170H352V206L334 222L12 240Z"/><path class="paint" d="M12 170H352${lines}"/></g>`,
  )
const thing = (id: Thing, x: number, k = 1, y = FLOOR) =>
  still(THINGS[id].m, `translate(${x} ${y}) scale(${k})`)
const people = (
  act: ActId,
  x: number,
  who?: readonly PersonId[],
  { k = K, y = FLOOR, after = 0 } = {},
) => put(perform(act, who), x, y, k, after)

const GOAL_LINES = 'M60 238L104 170M306 224L262 170'
const NET_LINES = 'M40 239L96 170M330 222L286 170'

const scene = (main: ActId, layers: Layer[], over: Partial<Picture> = {}): Picture => {
  const { seconds, poster, loop, stays } = perform(main)
  return { view: [0, 0, 364, 250], seconds, poster, loop, stays, layers, ...over }
}

const rain = (n: number): Layer[] =>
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

export const SCENES = {
  /** Nothing is open here: a lit, empty pitch, and somebody waves you in to start one. */
  noGames: () =>
    scene('wave', [
      panel('pitch', GOAL_LINES),
      thing('floodlight', 318, 0.78, 178),
      thing('goal', 218, 0.88, 176),
      still(BALLS.football, `translate(150 ${FLOOR - 10}) scale(.8)`),
      ...people('wave', 84),
    ]),
  /** Nothing new: two friends, two stools, iced tea. */
  quiet: () =>
    scene('tea', [
      panel('badminton'),
      thing('floodlight', 52, 0.66, 174),
      ...people('tea', 188, undefined, { k: 0.86 }),
    ]),
  /** The organiser goes through the list, the player waits on the bench. */
  approval: () =>
    scene('phone', [
      panel('pickleball', NET_LINES),
      thing('bench', 236, 0.72),
      ...people('sit', 214, ['student'], { y: FLOOR }),
      thing('bag', 300, 0.52),
      ...people('phone', 92),
    ]),
  /** No room left on the bench. */
  full: () =>
    scene('sit', [
      panel('pitch', GOAL_LINES),
      thing('bench', 184, 1.24, FLOOR + 2),
      ...people('sit', 74, ['striker'], { after: 1.9 }),
      ...people('sit', 142, ['winger'], { after: 0.9 }),
      ...people('sit', 210, ['back'], { after: 2.4 }),
      ...people('sit', 278, ['setter'], { after: 1.4 }),
    ]),
  /** You are in. */
  joined: () =>
    scene('highFive', [
      panel('pitch', GOAL_LINES),
      thing('goal', 268, 0.78, 174),
      ...people('highFive', 166, undefined, { k: 0.84 }),
    ]),
  /** Called off: the net goes home. */
  cancelled: () =>
    scene('carry', [
      panel('ink', NET_LINES),
      thing('floodlight', 316, 0.72, 176),
      ...people('carry', 178, undefined, { k: 0.84 }),
    ]),
  /** Rained off: a bag makes an umbrella. */
  rain: () =>
    scene('shelter', [
      panel('ink', GOAL_LINES),
      thing('goal', 252, 0.84, 176),
      still(
        '<path class="f-sky" opacity=".45" d="M196 214L216 206H282L304 212L286 220H214ZM52 224L64 218H104L116 222L104 228H66Z"/>',
      ),
      still(BALLS.football, 'translate(252 206) scale(.8)'),
      ...rain(14),
      ...people('shelter', 122),
    ]),
  /** Won: the last shot drops, a team mate is already in the air. */
  won: () =>
    scene(
      'shoot',
      [
        panel('basketball', NET_LINES),
        thing('hoop', 316, 0.85, 186),
        ...people('jump', 76, undefined, { k: 0.7, after: 0.05 }),
        ...people('shoot', 162),
      ],
      { poster: 1.22 },
    ),
  /** Lost: the other side helps you up. */
  lost: () =>
    scene('handUp', [
      panel('volleyball', GOAL_LINES),
      thing('scoreboard', 292, 0.66, 174),
      ...people('handUp', 146),
    ]),
  /** Not here: the ball is up on the floodlight. */
  notFound: () =>
    scene(
      'lookUp',
      [
        panel('pitch', GOAL_LINES),
        thing('goal', 196, 0.6, 172),
        thing('floodlight', 288, 0.98, 200),
        still(BALLS.football, 'translate(290 -18) scale(.9)'),
        ...people('lookUp', 100),
      ],
      { view: [0, -44, 364, 294] },
    ),
  /** Something broke: the referee stops play. */
  error: () =>
    scene('whistle', [
      panel('pickleball', GOAL_LINES),
      thing('cones', 270, 0.9),
      ...people('whistle', 128),
    ]),
  /** No connection: one more metre and it will work. */
  offline: () =>
    scene(
      'signal',
      [
        panel('ink'),
        thing('motorbike', 270, 0.72),
        thing('stool', 122, 1.05),
        ...people('signal', 122, undefined, { y: FLOOR - 45, k: 0.74 }),
      ],
      { view: [0, -20, 364, 270] },
    ),
  /** Where are you? A stop by the road, the phone out. */
  locating: () =>
    scene('phone', [
      panel('volleyball', 'M20 206H70M120 206H170M220 206H270M320 206H346'),
      thing('motorbike', 214, 0.9),
      moving(
        '<path class="f-tomato" d="M0 0L-22 -34V-52L-9 -66H9L22 -52V-34Z"/><path class="sh" d="M0 0L-22 -34V-52L-9 -66L-4 -66Z"/><path class="f-cream" d="M-8 -52H8V-36H-8Z"/>',
        (c) => ({
          t: `translate(306 ${(150 - 7 * Math.abs(sin((c / 1.5) * PI))).toFixed(1)}) scale(.9)`,
        }),
      ),
      ...put(perform('signalLow'), 104, FLOOR, K),
    ]),
  /** Opening a game: the board, the cones, a ball under the arm. */
  opening: () =>
    scene('phone', [
      panel('pitch', GOAL_LINES),
      thing('board', 240, 1.06),
      thing('cones', 304, 0.6, 212),
      ...people('phone', 112),
    ]),
  /** A team with nothing on: warm, and nobody to play. */
  teamIdle: () =>
    scene('stretch', [
      panel('tennis', GOAL_LINES),
      thing('goal', 186, 0.84, 174),
      thing('ballbag', 306, 0.78, 206),
      ...people('stretch', 92, ['veteran']),
      ...people('laces', 206, ['winger'], { y: FLOOR + 8 }),
    ]),
  /** Loading: a ball rolls along the line. Nobody has to stand for the wait. */
  loading: () => ({
    view: [-90, -84, 180, 96],
    seconds: 1.2,
    poster: 0,
    loop: true,
    layers: [
      ...[0, 1, 2, 3].map((i) =>
        // The ground goes back as far as the ball rolls: a fifth of its way round.
        moving('<path class="s-grey mid" d="M-9 2H9"/>', (c) => {
          const x = 68 - 34 * (i + c / 1.2)
          return { t: `translate(${x.toFixed(1)} 0)`, o: clamp(1.6 - Math.abs(x) / 44) }
        }),
      ),
      moving(FOOTBALL.turns, (c) => ({
        t: `translate(0 -27) scale(2.1) rotate(${((c / 1.2) * 72).toFixed(1)})`,
      })),
      still(FOOTBALL.shade, 'translate(0 -27) scale(2.1)'),
    ],
  }),
} satisfies Record<string, () => Picture>
export type SceneId = keyof typeof SCENES
