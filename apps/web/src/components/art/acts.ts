import { actionOf } from '../brand/moves'
import type { Pose as BrandPose } from '../brand/pose'
import { figure, type Joints, type Person } from './body'
import { actor, moving, still, type Acting, type Actor, type Layer, type Picture } from './draw'
import { person, type PersonId } from './people'
import {
  STAND,
  blend,
  clamp,
  ease,
  far,
  keyed,
  mix,
  near,
  pose,
  run,
  walk,
  type Key,
  type Pose,
} from './pose'
import { BALLS, HELD, RACKET_BAG, THINGS, type Ball } from './things'

/*
 * What people do. An act is one readable moment (`poster`) with a short go around it. Any person
 * can do any act; `cast` is who does it when nobody says otherwise. Loops are for waiting; the rest
 * ends in STAND, or in the pose it began with.
 */

type P = Partial<Pose>
type Box = Picture['view']
const { sin, PI } = Math
const VIEW: Box = [-100, -250, 200, 262]
const s = (over: P, base?: Pose) => pose(over, base)

/** Things only the whole act knows: a ball's place, given the person's joints. */
type Ballistics = (
  c: number,
  j: Joints,
) => { at: readonly [number, number]; turn?: number; show?: number }
const ball = (a: Acting, kind: Ball, to: Ballistics): Layer =>
  moving(BALLS[kind], (c) => {
    const b = to(c, a.last.joints!)
    const [x, y] = a.scene(b.at, c)
    return {
      t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(b.turn ?? 0).toFixed(0)})`,
      o: b.show ?? 1,
    }
  })

const solo = (
  who: Person,
  seconds: number,
  poster: number,
  how: Omit<Actor, 'who'>,
  rest: { view?: Box; loop?: boolean; before?: Layer[]; after?: (a: Acting) => Layer[] } = {},
): Picture => {
  const a = actor({ who, ...how })
  return {
    view: rest.view ?? VIEW,
    seconds,
    poster,
    loop: rest.loop,
    layers: [...(rest.before ?? []), a, ...(rest.after?.(a) ?? [])],
  }
}
/** Where a pose has the hand, or what is `reach` beyond it: the ball is met there. */
const meets = (who: Person, q: Pose, reach: number): readonly [number, number] => {
  const { hand, grip } = figure(who, q).joints
  const g = (grip * PI) / 180
  return [hand[0] + sin(g) * reach, hand[1] + Math.cos(g) * reach]
}
const keys =
  (...k: Key[]) =>
  (c: number) =>
    keyed(c, k)
const swing = (t: number, seconds: number) => sin((t / seconds) * 2 * PI)

// ---- calm poses other things build on
export const SIT = s({
  lean: 6,
  tn: 84,
  kn: 84,
  tf: 74,
  kf: 66,
  sn: 24,
  en: 52,
  sf: 34,
  ef: 50,
  hd: -4,
})
export const CHAIR = s({
  lean: 10,
  tn: 78,
  kn: 92,
  tf: 84,
  kf: 92,
  h: 17,
  ...near(6, -84),
  sf: 30,
  ef: 56,
  hd: -4,
})
const HIP = { ...far(20, -112) }

const LACES = s({
  lean: 62,
  tn: 88,
  kn: 96,
  tf: 4,
  kf: 104,
  af: 52,
  ...near(44, -20),
  ...far(56, -20),
  hd: -4,
})
const STRETCH = s({
  lean: 2,
  tn: -16,
  kn: 142,
  an: 140,
  tf: 2,
  kf: 3,
  ...near(-33, -103),
  sf: 100,
  ef: 8,
  hd: 0,
})
const LUNGE = s({
  lean: 2,
  tn: 74,
  kn: 78,
  tf: -42,
  kf: 12,
  af: 40,
  sn: 190,
  en: 2,
  sf: 168,
  ef: 6,
  hd: -12,
})
const DIVE_LOW = s({
  lean: 36,
  tn: 58,
  kn: 92,
  tf: 20,
  kf: 84,
  sn: 30,
  en: 60,
  sf: 46,
  ef: 60,
  hd: -20,
})
const DIVE = s({
  lean: 66,
  tn: -52,
  kn: 22,
  tf: -18,
  kf: 62,
  an: 60,
  af: 50,
  h: 58,
  sn: 118,
  en: 8,
  sf: 108,
  ef: 10,
  hd: -30,
})
const DIVED = s({
  lean: 84,
  tn: -78,
  kn: 16,
  tf: -62,
  kf: 40,
  an: 80,
  af: 70,
  h: 0,
  sn: 92,
  en: 14,
  sf: 88,
  ef: 16,
  hd: -40,
})
const SLIDE = s({
  lean: -34,
  tn: 84,
  kn: 4,
  tf: 82,
  kf: 158,
  an: -20,
  af: 60,
  ...near(-56, -6),
  sf: 104,
  ef: 24,
  hd: 22,
})
const CROUCH = s({
  lean: 26,
  tn: 44,
  kn: 80,
  tf: 36,
  kf: 78,
  sn: -56,
  en: 30,
  sf: -40,
  ef: 30,
  hd: -22,
})
const RISE = s({
  lean: -14,
  tn: -14,
  kn: 62,
  tf: 14,
  kf: 84,
  an: 50,
  af: 60,
  h: 46,
  sn: -64,
  en: 54,
  sf: 72,
  ef: 64,
  hd: -16,
})
const NOD = s({
  lean: 20,
  tn: 6,
  kn: 54,
  tf: 26,
  kf: 70,
  an: 40,
  af: 50,
  h: 48,
  sn: -78,
  en: 60,
  sf: 46,
  ef: 80,
  hd: 6,
})
const HEADED = [60, -250] as const
const COCKED = s({
  lean: -16,
  tn: -26,
  kn: 76,
  tf: 10,
  kf: 62,
  an: 50,
  af: 50,
  h: 44,
  sn: 196,
  en: 84,
  sf: 142,
  ef: 14,
  hd: -14,
})
const SPIKE = s({
  lean: 8,
  tn: -4,
  kn: 52,
  tf: 24,
  kf: 50,
  an: 44,
  af: 40,
  h: 50,
  sn: 178,
  en: -4,
  sf: 42,
  ef: 84,
  hd: -14,
})
const SPIKED = s({
  lean: 28,
  tn: 4,
  kn: 34,
  tf: 28,
  kf: 44,
  an: 16,
  af: 10,
  h: 10,
  sn: 58,
  en: 20,
  sf: -20,
  ef: 60,
  hd: -10,
})
const DINK_A = s({
  lean: 34,
  tn: 56,
  kn: 66,
  tf: -16,
  kf: 38,
  af: 30,
  sn: 10,
  en: 34,
  sf: -34,
  ef: 60,
  hd: -14,
  wn: 20,
})
const DINK_B = s({
  lean: 38,
  tn: 60,
  kn: 68,
  tf: -18,
  kf: 36,
  af: 30,
  sn: 54,
  en: 22,
  sf: -44,
  ef: 60,
  hd: -18,
  wn: 26,
})
const DINK: Key[] = [
  [0, DINK_A],
  [0.42, DINK_A],
  [0.7, DINK_B],
  [1.1, DINK_B],
  [1.8, DINK_A],
]
const TOSS = s({
  lean: -12,
  tn: 14,
  kn: 34,
  tf: 24,
  kf: 40,
  sn: 208,
  en: 96,
  sf: 172,
  ef: 6,
  hd: -30,
})
const SERVE = s({
  lean: 12,
  tn: -10,
  kn: 10,
  tf: 12,
  kf: 26,
  an: 40,
  af: 30,
  h: 14,
  sn: 162,
  en: 8,
  sf: 46,
  ef: 96,
  hd: -26,
})
const SERVED = s({
  lean: 30,
  tn: 30,
  kn: 30,
  tf: -26,
  kf: 30,
  af: 40,
  sn: 44,
  en: 14,
  sf: -10,
  ef: 80,
  hd: -14,
})
/** The far hand brings something to the lips, from the front, so the near arm leaves the face free. */
const toLips = (who: Person, q: Pose, dx: number, dy: number): Pose => {
  const { mouth } = figure(who, q).joints
  return { ...q, ...far(mouth[0] + dx, mouth[1] + dy) }
}
const DRINK = s({ lean: -8, tn: -10, kn: 4, tf: 14, kf: 8, sn: -44, en: 96, wf: 62, hd: -22 })
const TIME = s({ lean: 6, tn: -10, kn: 6, tf: 16, kf: 12, ...near(40, -152), ...HIP, hd: 20 })
const WHISTLING = s({ lean: 2, tn: -16, kn: 6, tf: 18, kf: 8, sn: -96, en: -4, hd: -8, gf: 1 })
const PHONE = s({
  lean: 5,
  tn: -7,
  kn: 4,
  tf: 12,
  kf: 8,
  sn: -34,
  en: 66,
  ...far(48, -152),
  wf: 14,
  hd: 14,
})

/** Under the near arm. */
const UNDER_ARM = (kind: Ball) => `<g transform="translate(-6 0) scale(1.5)">${BALLS[kind]}</g>`

/** Bend, jump and land, over and over; `at` puts a group out of step. */
const hopping = (hop: number, up: P, at: number, high: number) => {
  const low = s({
    lean: 12,
    tn: 30,
    kn: 58,
    tf: 26,
    kf: 56,
    sn: 60,
    en: 90,
    sf: 60,
    ef: 90,
    hd: -14,
  })
  const top = s({ tn: -14, kn: 52, tf: 12, kf: 66, an: 40, af: 50, hd: -20, ...up })
  return (c: number) => {
    const air = clamp(sin(clamp(((c / hop + at) % 1) / 0.8) * PI))
    return { ...blend(low, top, ease(clamp(air * 1.4))), h: high * air }
  }
}

/** The ring `shoot` aims at, from where the shooter sits. */
export const RIM = [176, -160] as const

export type ActId = keyof typeof ACTS
type Act = { cast: readonly PersonId[]; make: (...who: Person[]) => Picture }
const act = <const A extends Act>(a: A) => a

export const ACTS = {
  laces: act({
    cast: ['winger'],
    make: (w) =>
      solo(
        w!,
        2.4,
        0,
        {
          pose: (c) => {
            const k = ease(clamp(Math.abs(swing(c, 2.4)) * 1.3))
            return {
              ...LACES,
              nx: 46 - 13 * k,
              ny: -20 - 13 * k,
              fx: 54 + 12 * k,
              fy: -20 - 12 * k,
            }
          },
        },
        { loop: true, view: [-80, -160, 180, 172] },
      ),
  }),
  stretch: act({
    cast: ['veteran'],
    make: (w) =>
      solo(
        w!,
        3.2,
        0.8,
        {
          pose: (c) => ({
            ...STRETCH,
            sf: 100 + 7 * swing(c, 3.2),
            lean: 2 + 1.6 * swing(c, 1.6),
            ny: -103,
          }),
        },
        { loop: true },
      ),
  }),
  lunge: act({
    cast: ['setter'],
    make: (w) =>
      solo(w!, 2.8, 0.9, {
        pose: keys([0, STAND], [0.8, LUNGE], [1.6, s({ lean: 0 }, LUNGE)], [2.6, STAND]),
      }),
  }),
  save: act({
    cast: ['keeper'],
    make: (w) =>
      solo(
        w!,
        2.6,
        0.56,
        {
          pose: keys(
            [0, STAND],
            [0.3, DIVE_LOW],
            [0.56, DIVE],
            [0.86, DIVED],
            [1.5, DIVED],
            [2.2, STAND],
          ),
          go: (c) => mix(0, 64, clamp((c - 0.3) / 0.5)) - 64 * ease(clamp((c - 1.5) / 0.7)),
        },
        {
          view: [-110, -200, 330, 212],
          after: (a) => [
            ball(a, 'football', (c, j) => {
              const held = [
                (j.hand[0] + j.handFar[0]) / 2 + 13,
                (j.hand[1] + j.handFar[1]) / 2 - 4,
              ] as const
              const k = clamp(c / 0.56)
              return k < 1
                ? {
                    at: [mix(260, held[0], k), mix(-60, held[1], k)],
                    turn: k * -400,
                    show: clamp(c * 6),
                  }
                : { at: held, show: c > 1.7 ? clamp((2 - c) * 4) : 1 }
            }),
          ],
        },
      ),
  }),
  tackle: act({
    cast: ['back'],
    make: (w) =>
      solo(
        w!,
        2.4,
        0.62,
        {
          pose: keys([0, run(0.6)], [0.4, SLIDE], [1.3, SLIDE], [2, STAND]),
          go: (c) => mix(-70, 0, 1 - (1 - clamp(c / 0.9)) ** 2),
        },
        {
          view: [-120, -210, 300, 222],
          before: [
            moving('<path class="s-cream mid" d="M-70 -6H-120M-64 -14H-96M-74 2H-104"/>', (c) => ({
              t: 'translate(0)',
              o: c > 0.35 && c < 0.95 ? 0.7 : 0,
            })),
          ],
          after: (a) => [
            ball(a, 'football', (c) => {
              const f = clamp((c - 0.62) / 0.6)
              return {
                at: [114 + f * 70, -14 - 26 * sin(f * PI)],
                turn: f * 360,
                show: f < 1 ? 1 : 0,
              }
            }),
          ],
        },
      ),
  }),
  header: act({
    cast: ['striker'],
    make: (w) =>
      solo(
        w!,
        2.2,
        0.72,
        {
          pose: keys(
            [0, STAND],
            [0.34, CROUCH],
            [0.62, RISE],
            [0.74, NOD, 'line'],
            [1.05, s({ h: 0 }, CROUCH)],
            [1.6, STAND],
          ),
        },
        {
          view: [-100, -290, 230, 302],
          after: (a) => [
            ball(a, 'football', (c) => {
              const k = clamp(c / 0.72)
              const f = (c - 0.72) / 0.5
              return k < 1
                ? {
                    at: [mix(130, HEADED[0], k), mix(-290, HEADED[1], k)],
                    turn: k * -300,
                    show: clamp(c * 5),
                  }
                : {
                    at: [HEADED[0] + f * 150, HEADED[1] + f * 60],
                    turn: f * 500,
                    show: f < 1 ? 1 : 0,
                  }
            }),
          ],
        },
      ),
  }),
  spike: act({
    cast: ['setter'],
    make: (w) => {
      const met = meets(w!, SPIKE, 20)
      return solo(
        w!,
        2.2,
        0.78,
        {
          pose: keys(
            [0, STAND],
            [0.34, CROUCH],
            [0.64, COCKED],
            [0.78, SPIKE, 'line'],
            [1, SPIKED],
            [1.6, STAND],
          ),
          open: true,
        },
        {
          view: [-100, -290, 220, 302],
          after: (a) => [
            ball(a, 'volleyball', (c) => {
              const k = clamp(c / 0.78)
              const f = (c - 0.78) / 0.34
              return k < 1
                ? {
                    at: [mix(met[0] + 40, met[0], k), mix(-190, met[1], 1 - (1 - k) ** 2)],
                    turn: k * 160,
                    show: clamp(c * 5),
                  }
                : { at: [met[0] + f * 170, met[1] + f * 230], turn: f * 500, show: f < 1 ? 1 : 0 }
            }),
          ],
        },
      )
    },
  }),
  dink: act({
    cast: ['student'],
    make: (w) => {
      const met = meets(w!, keyed(0.6, DINK), 34)
      return solo(
        w!,
        1.8,
        0.6,
        { pose: keys(...DINK), held: { near: HELD.paddle } },
        {
          loop: true,
          view: [-90, -210, 260, 222],
          after: (a) => [
            ball(a, 'pickle', (c) => {
              const k = clamp(c / 0.6)
              const f = clamp((c - 0.6) / 0.9)
              return k < 1
                ? {
                    at: [mix(160, met[0], k), mix(-20, met[1], k) - 40 * sin(k * PI)],
                    show: clamp(c * 6),
                  }
                : {
                    at: [met[0] + f * 74, met[1] - 88 * sin(f * PI * 0.62)],
                    turn: f * 200,
                    show: clamp((1 - f) * 6),
                  }
            }),
          ],
        },
      )
    },
  }),
  serve: act({
    cast: ['runner'],
    make: (w) => {
      const met = meets(w!, SERVE, 47)
      return solo(
        w!,
        2.6,
        0.86,
        {
          pose: keys(
            [0, STAND],
            [0.6, TOSS],
            [0.86, TOSS],
            [1.04, SERVE, 'line'],
            [1.26, SERVED],
            [2, STAND],
          ),
          held: { near: HELD.round },
        },
        {
          view: [-110, -330, 230, 342],
          after: (a) => [
            ball(a, 'tennis', (c, j) => {
              const hold = [j.handFar[0] + 4, j.handFar[1] - 12] as const
              if (c < 0.5) return { at: hold, show: clamp(c * 5) }
              const k = clamp((c - 0.5) / 0.54)
              const f = (c - 1.04) / 0.3
              return k < 1
                ? { at: [mix(hold[0], met[0], k), mix(hold[1], met[1], 1 - (1 - k) ** 2)] }
                : { at: [met[0] + f * 200, met[1] + f * 170], show: f < 1 ? 1 : 0 }
            }),
          ],
        },
      )
    },
  }),
  drink: act({
    cast: ['back'],
    make: (w) => {
      const up = toLips(w!, DRINK, 29, -16)
      const more = toLips(w!, s({ hd: -26, wf: 66 }, DRINK), 29, -17)
      const low = s({ sn: -44, en: 96, ...far(48, -128), wf: 150 }, STAND)
      return solo(w!, 3, 1.2, {
        pose: keys([0, low], [0.7, up], [1.3, more], [2, up], [2.8, low]),
        held: { far: HELD.bottle },
      })
    },
  }),
  time: act({
    cast: ['organiser'],
    make: (w) =>
      solo(
        w!,
        2.4,
        0.4,
        {
          // The toe taps.
          pose: (c) => ({
            ...TIME,
            af: -14 * clamp(sin(c * PI * 5)) * (c % 2.4 < 1.6 ? 1 : 0),
            hd: 20 - 3 * swing(c, 2.4),
          }),
        },
        {
          loop: true,
          after: (a) => [
            moving(
              '<path class="f-sun" d="M-6 -4H7V8H-6Z"/><path class="f-deep" d="M-4 -6H5V10H-4Z"/><path class="s-cream thin" d="M.5 -2V2H4"/>',
              () => {
                const [x, y] = a.scene([32, -150], 0)
                return { t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(4)` }
              },
            ),
          ],
        },
      ),
  }),
  wave: act({
    cast: ['friend'],
    make: (w) =>
      solo(
        w!,
        1.6,
        0.2,
        {
          pose: (c) => ({
            ...STAND,
            lean: 2,
            sf: 118,
            ef: 34 + 26 * swing(c, 0.8),
            sn: -46,
            en: 98,
            hd: -8,
          }),
          open: true,
        },
        { loop: true, view: [-100, -260, 200, 272] },
      ),
  }),
  whistle: act({
    cast: ['referee'],
    make: (w) => {
      const blow = toLips(w!, WHISTLING, 17, 6)
      return solo(
        w!,
        2.2,
        0.8,
        {
          pose: keys(
            [0, s({ ...far(46, -128) }, STAND)],
            [0.45, blow],
            [0.9, s({ sn: -92 }, blow)],
            [1.4, blow],
            [2, s({ ...far(46, -128) }, STAND)],
          ),
          held: { far: HELD.whistle },
          open: true,
        },
        {
          view: [-110, -250, 220, 262],
          after: (a) => [
            // The sound, for as long as the whistle is at the lips.
            moving('<path class="s-tomato mid" d="M0 -12L12 -20M3 0H18M0 12L12 20"/>', (c) => {
              const [x, y] = a.scene([blow.fx + 24, blow.fy], c)
              return {
                t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(1 + 0.12 * swing(c, 0.3)).toFixed(2)})`,
                o: c > 0.45 && c < 1.4 ? 1 : 0,
              }
            }),
          ],
        },
      )
    },
  }),
  phone: act({
    cast: ['organiser'],
    make: (w) =>
      solo(
        w!,
        3,
        0,
        {
          pose: (c) => ({ ...PHONE, hd: 14 + 3 * swing(c, 3), fy: -152 + swing(c, 1.5) }),
          held: { far: HELD.phone, side: UNDER_ARM('football') },
        },
        { loop: true },
      ),
  }),
  late: act({
    cast: ['late'],
    make: (w) =>
      solo(
        w!,
        0.84,
        0.03,
        { pose: (c) => run((c / 0.84) * 2 * PI), held: { back: RACKET_BAG } },
        {
          loop: true,
          view: [-130, -230, 250, 242],
          before: [0, 1, 2].map((i) =>
            moving('<path class="s-grey" d="M0 0H-46"/>', (c) => ({
              t: `translate(${(-70 - ((c / 0.42 + i * 0.4) % 1) * 40).toFixed(1)} ${-160 + i * 44})`,
              o: 0.8,
            })),
          ),
        },
      ),
  }),
  push: act({
    cast: ['guard'],
    make: (w) =>
      solo(
        w!,
        1.4,
        0.3,
        {
          pose: (c) => {
            const k = ease(clamp(((c % 1.4) / 1.4) * 2)) - ease(clamp(((c % 1.4) / 1.4) * 2 - 1))
            return {
              ...CHAIR,
              lean: 8 + 20 * k,
              nx: -16 + 48 * k,
              ny: -78 + 6 * k - 6 * sin(k * PI),
              gf: 1,
              fx: -4 + 48 * k,
              fy: -78,
              spin: (c / 1.4) * 60,
              hd: -8,
            }
          },
        },
        { loop: true, view: [-90, -220, 190, 232] },
      ),
  }),
  /** From the chair: the ball goes up from the far hand and down through a ring at RIM. */
  shoot: act({
    cast: ['guard'],
    make: (w) => {
      const hold = s({ lean: 6, ...near(38, -146), ...far(48, -148), hd: -6 }, CHAIR)
      const free = s({ lean: 4, gn: 0, sn: 58, en: 46, gf: 0, sf: 152, ef: 6, hd: -20 }, CHAIR)
      const loose = s({ lean: 6, gn: 0, sn: 44, en: 48, gf: 0, sf: 136, ef: 18, hd: -18 }, CHAIR)
      const { handFar } = figure(w!, free).joints
      const up = ((free.sf + free.ef) * PI) / 180
      const from = [handFar[0] + sin(up) * 24, handFar[1] + Math.cos(up) * 24] as const
      const [rx, ry] = [RIM[0] / w!.tall, RIM[1] / w!.tall]
      return solo(
        w!,
        2.7,
        0.56,
        {
          pose: keys([0, hold], [0.2, hold], [0.5, free], [1.5, loose], [2.4, hold]),
          open: true,
        },
        {
          view: [-90, -300, 300, 312],
          after: (a) => [
            ball(a, 'basketball', (c, j) => {
              const held = [
                (j.hand[0] + j.handFar[0]) / 2 + 12,
                (j.hand[1] + j.handFar[1]) / 2 - 12,
              ] as const
              if (c < 0.5) {
                const k = ease(clamp((c - 0.2) / 0.3))
                return { at: [mix(held[0], from[0], k), mix(held[1], from[1], k)] }
              }
              const k = clamp((c - 0.5) / 0.75)
              const f = clamp((c - 1.25) / 0.35)
              if (k < 1)
                return {
                  at: [mix(from[0], rx, k), mix(from[1], ry, k) - 198 * k * (1 - k)],
                  turn: k * -260,
                }
              // Through the net, down and gone; the next one is in the hands when the arms are back.
              if (c < 2.2) return { at: [rx, ry + 130 * f * f], show: clamp((1 - f) * 3) }
              return { at: held, show: clamp((c - 2.25) * 5) }
            }),
          ],
        },
      )
    },
  }),
  jump: act({
    cast: ['centre'],
    make: (w) =>
      solo(
        w!,
        0.9,
        0.36,
        { pose: hopping(0.9, { lean: -2, sn: 196, en: 4, sf: 158, ef: 10 }, 0, 24) },
        { loop: true, view: [-100, -300, 200, 312] },
      ),
  }),
  sit: act({
    cast: ['runner'],
    make: (w) =>
      solo(
        w!,
        3,
        0,
        {
          pose: (c) => ({
            ...SIT,
            af: -12 * clamp(sin(c * PI * 4)) * (c < 1.5 ? 1 : 0),
            hd: -4 + 4 * swing(c, 3),
          }),
        },
        { loop: true },
      ),
  }),
  /** Where the ball went: head back, a straight arm and a finger. */
  lookUp: act({
    cast: ['veteran'],
    make: (w) =>
      solo(
        w!,
        3,
        0,
        {
          pose: (c) => ({
            ...STAND,
            lean: -5,
            sf: 134 + 2 * swing(c, 1.5),
            ef: 2,
            sn: -46,
            en: 98,
            hd: -26 + 3 * swing(c, 3),
          }),
          held: { far: HELD.finger },
        },
        { loop: true, view: [-90, -260, 200, 272] },
      ),
  }),
  signal: act({
    cast: ['student'],
    make: (w) =>
      solo(
        w!,
        2.4,
        0,
        {
          pose: (c) => ({
            ...STAND,
            lean: 1 + 2 * swing(c, 2.4),
            an: 14,
            af: 14,
            tn: -4,
            tf: 6,
            sf: 164 + 14 * swing(c, 2.4),
            ef: 8,
            sn: -30,
            en: 14,
            hd: -26,
          }),
          held: { far: HELD.phone },
        },
        { loop: true },
      ),
  }),
  signalLow: act({
    cast: ['late'],
    make: (w) =>
      solo(
        w!,
        3,
        0,
        {
          pose: (c) => ({
            ...STAND,
            ...far(50, -150),
            wf: 12 + 3 * swing(c, 3),
            sn: -46,
            en: 98,
            hd: 14,
          }),
          held: { far: HELD.phone, back: RACKET_BAG },
        },
        { loop: true },
      ),
  }),
  shelter: act({
    cast: ['winger'],
    make: (w) =>
      solo(
        w!,
        0.84,
        0.03,
        {
          pose: (c) =>
            run((c / 0.84) * 2 * PI, { ...near(6, -236), ...far(40, -232), lean: 16, hd: -6 }),
        },
        {
          loop: true,
          view: [-110, -280, 220, 292],
          after: (a) => [
            moving(`<g transform="scale(.82)">${THINGS.bag.m}</g>`, (c) => {
              const j = a.last.joints!
              const [x, y] = a.scene(
                [(j.hand[0] + j.handFar[0]) / 2 - 4, (j.hand[1] + j.handFar[1]) / 2 + 4],
                c,
              )
              return { t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(5)` }
            }),
          ],
        },
      ),
  }),
  highFive: act({
    cast: ['striker', 'smasher'],
    make: (a, b) => {
      const met = 1.0
      const side = (w: Person, x: number, flip: boolean): Actor => {
        const k = w.tall
        const up = s({
          lean: 9,
          tn: 46,
          kn: 78,
          tf: -8,
          kf: 14,
          an: 20,
          af: 34,
          h: 16,
          ...near(46 / k, -222 / k),
          sf: -34,
          ef: 60,
          hd: -14,
        })
        return {
          who: w,
          x,
          flip,
          open: true,
          pose: keys(
            [0, STAND],
            [0.6, s({ sn: -40, en: 60 }, CROUCH)],
            [met, up],
            [met + 0.16, up],
            [1.6, STAND],
          ),
        }
      }
      const pair = [side(a!, -46, false), side(b!, 46, true)].map(actor)
      return {
        view: [-130, -290, 260, 302],
        seconds: 2.4,
        poster: met,
        layers: [
          ...pair,
          moving(
            '<path class="f-sun" d="M-3 -14L0 -40L4 -14ZM12 -8L34 -24L17 -2ZM-12 -8L-34 -24L-17 -2Z"/>',
            (c) => {
              const k = (c - met + 0.02) / 0.3
              return {
                t: `translate(0 -230) scale(${(0.7 + clamp(k) * 0.6).toFixed(2)})`,
                o: k >= 0 && k < 1 ? 1 - k * k : 0,
              }
            },
          ),
        ],
      }
    },
  }),
  cheer: act({
    cast: ['back', 'winger', 'keeper'],
    make: (a, b, c) => ({
      view: [-170, -300, 340, 312],
      seconds: 1.8,
      poster: 0.45,
      layers: [
        actor({
          who: a!,
          x: -92,
          pose: hopping(0.9, { lean: -2, sn: 196, en: 4, sf: 158, ef: 10 }, 0.12, 20),
        }),
        actor({
          who: c!,
          x: 92,
          flip: true,
          pose: hopping(0.9, { lean: 0, sn: 200, en: -6, sf: 62, ef: 92 }, 0.8, 16),
        }),
        actor({
          who: b!,
          x: 0,
          pose: hopping(
            0.9,
            { lean: -6, sn: 206, en: -14, sf: 150, ef: 16, tn: 34, kn: 88, tf: -24, kf: 60 },
            0,
            52,
          ),
        }),
      ],
    }),
  }),
  carry: act({
    cast: ['student', 'striker'],
    make: (a, b) => {
      const step = (x: number, w: Person, off: number): Actor => ({
        who: w,
        x,
        pose: (c) => ({
          ...walk((c / 1.1) * 2 * PI + off),
          ...near(-4 / w.tall, -98 / w.tall),
          sf: 40 * sin((c / 1.1) * 2 * PI + off),
          ef: 30,
        }),
      })
      return {
        view: [-190, -262, 380, 274],
        seconds: 1.1,
        poster: 0.1,
        loop: true,
        layers: [
          actor(step(-112, a!, 0)),
          actor(step(112, b!, 2)),
          moving(
            '<path class="s-ink mid" d="M-116 -98L-126 -74M-116 -98L-104 -74M108 -98L98 -74M108 -98L120 -74"/><path class="f-white" d="M-150 -76L-142 -84H140L148 -76V-54L140 -46H-142L-150 -54Z"/><path class="s-grey thin" d="M-138 -84L-112 -46M-112 -84L-86 -46M-86 -84L-60 -46M-60 -84L-34 -46M-34 -84L-8 -46M-8 -84L18 -46M18 -84L44 -46M44 -84L70 -46M70 -84L96 -46M96 -84L122 -46M-112 -84L-138 -46M-86 -84L-112 -46M-60 -84L-86 -46M-34 -84L-60 -46M-8 -84L-34 -46M18 -84L-8 -46M44 -84L18 -46M70 -84L44 -46M96 -84L70 -46M122 -84L96 -46"/><path class="sh" d="M-150 -62H148V-54L140 -46H-142L-150 -54Z"/><path class="f-tomato" d="M-130 -84H-122V-46H-130ZM-108 -84H-100V-46H-108ZM94 -84H102V-46H94ZM116 -84H124V-46H116Z"/>',
            (c) => ({
              t: `translate(0 ${(1.6 * sin((c / 1.1) * 4 * PI)).toFixed(1)})`,
            }),
          ),
        ],
      }
    },
  }),
  tea: act({
    cast: ['friend', 'veteran'],
    make: (a, b) => {
      const sip = (w: Person, x: number, flip: boolean, at: number): Actor => {
        const low = s({ ...near(52, -96), wn: 184, sf: 34, ef: 40 }, SIT)
        const up = s({ ...near(46, -138), wn: 226, hd: -14 }, low)
        return {
          who: w,
          x,
          flip,
          held: { near: HELD.tea },
          pose: (c) =>
            keyed((c + at) % 4, [
              [0, low],
              [0.8, up],
              [1.8, up],
              [2.6, low],
            ]),
        }
      }
      return {
        view: [-190, -200, 380, 212],
        seconds: 4,
        poster: 1,
        loop: true,
        layers: [
          still(THINGS.stool.m, 'translate(-104 0) scale(1.1)'),
          still(THINGS.stool.m, 'translate(104 0) scale(1.1)'),
          still(THINGS.tea.m),
          actor(sip(a!, -104, false, 0)),
          actor(sip(b!, 104, true, 2.1)),
        ],
      }
    },
  }),
  handUp: act({
    cast: ['runner', 'winger'],
    make: (a, b) => {
      const grab = (k: number) => [mix(12, 2, k), mix(-84, -122, k)] as const
      const rise = (c: number) => ease(clamp((c - 0.9) / 0.6))
      const down = s({ lean: -14, tn: 70, kn: 92, tf: 96, kf: 104, sf: -34, ef: 6, hd: 0 })
      const mid = s({ lean: 22, tn: 36, kn: 62, tf: 20, kf: 56, sf: -20, ef: 40, hd: -10 })
      const up = s({ lean: 4, sf: 20, ef: 30, hd: -4 }, STAND)
      const [xa, xb] = [-38, 52]
      return {
        view: [-140, -250, 280, 262],
        seconds: 2.4,
        poster: 0.8,
        stays: 1.9,
        layers: [
          actor({
            who: b!,
            x: xb,
            flip: true,
            open: true,
            pose: (c) => {
              const k = rise(c)
              const [x, y] = grab(k)
              const q = k < 0.5 ? blend(down, mid, k * 2) : blend(mid, up, k * 2 - 1)
              return { ...q, gn: 1, nx: (xb - x) / b!.tall, ny: y / b!.tall }
            },
          }),
          actor({
            who: a!,
            x: xa,
            open: true,
            pose: (c) => {
              const k = rise(c)
              const [x, y] = grab(k)
              return {
                ...blend(
                  s({ lean: 30, tn: 34, kn: 40, tf: -20, kf: 26, af: 20, sf: -30, ef: 40, hd: -8 }),
                  s({ lean: 0, sf: 24, ef: 30 }, STAND),
                  k,
                ),
                gn: 1,
                nx: (x - xa) / a!.tall,
                ny: y / a!.tall,
              }
            },
          }),
        ],
      }
    },
  }),
} as const

/** Today's sport actions (brand/moves.ts), for anybody of the cast. */
const PROP = { racket: HELD.racket, paddle: HELD.paddle, round: HELD.round, bat: HELD.bat } as const
const BALL = {
  football: 'football',
  basketball: 'basketball',
  shuttle: 'shuttle',
  pickle: 'pickle',
  tennis: 'tennis',
  volleyball: 'volleyball',
  small: 'small',
} as const
const widen = (q: BrandPose): Pose => {
  const lean = q.lean * 1.38 + 2.5
  return s({
    ...q,
    lean,
    sn: q.sn + lean * 0.4,
    sf: q.sf + lean * 0.4,
    tn: q.tn * 1.1,
    tf: q.tf * 1.1,
    hd: q.hd - 3,
  })
}
export function sportAct(sport: string, who: Person): Picture | null {
  const a = actionOf(sport)
  if (!a) return null
  return solo(
    who,
    a.seconds,
    a.poster,
    { pose: (c) => widen(a.pose(c)), held: a.prop && { near: PROP[a.prop] } },
    {
      view: [-120, -300, 260, 312],
      after: (x) => [
        ball(x, BALL[a.ball], (c, j) => {
          const b = a.ballAt(c, { hand: j.hand, grip: j.grip, toe: j.toe, d: {}, at: {} })
          return { at: b.at, turn: b.turn, show: Math.round(b.show * 100) / 100 }
        }),
      ],
    },
  )
}

/** An act by its usual people, or by others. */
export function perform(id: ActId, who?: readonly PersonId[]): Picture {
  const a: Act = ACTS[id]
  return a.make(...(who ?? a.cast).map(person))
}

const ON_HIPS: P = { sn: -48, en: 100, sf: -30, ef: 92 }
/** How each person stands when nothing happens: a stance and a thing of their own. */
const OWN: Record<PersonId, { pose?: P; held?: Actor['held']; open?: boolean; ball?: Ball }> = {
  striker: { pose: { ...ON_HIPS, tn: -14, tf: 20, kf: 6 }, ball: 'football' },
  winger: {
    pose: {
      lean: 10,
      tn: 26,
      kn: 52,
      an: 12,
      tf: -6,
      kf: 6,
      sn: -40,
      en: 70,
      sf: 44,
      ef: 70,
      h: 0,
    },
  },
  back: { pose: { lean: 0, ...near(30, -140), ...far(2, -138), tn: -14, tf: 18, hd: 0 } },
  veteran: { pose: { sn: 34, en: 112, wn: -88, sf: -26, ef: 88 }, held: { near: HELD.racket } },
  smasher: {
    pose: { lean: 0, tn: -4, tf: 10, sn: -20, en: 40, wn: 60, sf: 120, ef: 40, hd: -10 },
    held: { near: HELD.racket },
  },
  setter: { pose: { lean: 2, sf: 60, ef: 66, sn: 40, en: 80 }, ball: 'volleyball' },
  student: { pose: { sn: 14, en: 88, wn: 40, sf: 30, ef: 30 }, held: { near: HELD.paddle } },
  runner: { pose: { lean: -2, tn: -12, tf: 16, sn: -30, en: 12, sf: 166, ef: 20, hd: -10 } },
  guard: {},
  centre: { pose: { sn: -34, en: 74 }, held: { side: UNDER_ARM('basketball') } },
  keeper: {
    pose: { lean: 18, tn: 30, kn: 52, tf: 24, kf: 44, sn: 30, en: 50, sf: 66, ef: 40, hd: -14 },
    open: true,
  },
  organiser: { pose: PHONE, held: { far: HELD.phone, side: UNDER_ARM('football') } },
  referee: {
    pose: toLips(person('referee'), WHISTLING, 17, 6),
    held: { far: HELD.whistle },
    open: true,
  },
  friend: {
    pose: { ...near(40, -140), wn: 186, sf: -30, ef: 92, hd: -4 },
    held: { near: HELD.tea },
  },
  late: {
    pose: { ...near(34, -150), sf: 20, ef: 20, hd: 16, lean: 12 },
    held: { back: RACKET_BAG },
  },
}
export function portrait(id: PersonId): Picture {
  const own = OWN[id]
  const who = person(id)
  const q = who.chair ? CHAIR : s(own.pose ?? {}, STAND)
  return solo(
    who,
    1,
    0,
    { pose: () => q, held: own.held, open: own.open },
    {
      view: [-90, -275, 180, 288],
      after: (a) =>
        own.ball
          ? [
              ball(a, own.ball, (_, j) =>
                id === 'setter'
                  ? {
                      at: [
                        (j.hand[0] + j.handFar[0]) / 2 + 4,
                        Math.min(j.hand[1], j.handFar[1]) - 16,
                      ],
                    }
                  : { at: [38, -14] },
              ),
            ]
          : [],
    },
  )
}
