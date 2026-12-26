import { figure, type Joints, type Person } from './body'
import { actor, moving, type Acting, type Actor, type Layer, type Picture } from './draw'
import { person, type PersonId } from './people'
import { blend, clamp, ease, far, keyed, near, pose, type Key, type Pose } from './pose'
import { BALLS, type Ball } from './things/balls'

/* What the acts share: how one is put together, and the poses more than one of them passes through. */

/** One readable moment (`poster`) with a short go around it. `cast` does it when nobody says otherwise. */
export type Act = { cast: readonly PersonId[]; make: (...who: Person[]) => Picture }

/*
 * What people do. An act is one readable moment (`poster`) with a short go around it. Any person
 * can do any act; `cast` is who does it when nobody says otherwise. Loops are for waiting; the rest
 * ends in STAND, or in the pose it began with.
 */

export type P = Partial<Pose>

export type Box = Picture['view']

const { PI, sin } = Math

export const VIEW: Box = [-100, -250, 200, 262]

export const s = (over: P, base?: Pose) => pose(over, base)

/** Things only the whole act knows: a ball's place, given the person's joints. */
export type Ballistics = (
  c: number,
  j: Joints,
) => { at: readonly [number, number]; turn?: number; show?: number }

export const ball = (a: Acting, kind: Ball, to: Ballistics): Layer =>
  moving(BALLS[kind], (c) => {
    const b = to(c, a.last.joints!)
    const [x, y] = a.scene(b.at, c)
    return {
      t: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(b.turn ?? 0).toFixed(0)})`,
      o: b.show ?? 1,
    }
  })

export const solo = (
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
export const meets = (who: Person, q: Pose, reach: number): readonly [number, number] => {
  const { hand, grip } = figure(who, q).joints
  const g = (grip * PI) / 180
  return [hand[0] + sin(g) * reach, hand[1] + Math.cos(g) * reach]
}

export const keys =
  (...k: Key[]) =>
  (c: number) =>
    keyed(c, k)

export const swing = (t: number, seconds: number) => sin((t / seconds) * 2 * PI)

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

export const CROUCH = s({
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

export const WHISTLING = s({
  lean: 2,
  tn: -16,
  kn: 6,
  tf: 18,
  kf: 8,
  sn: -96,
  en: -4,
  hd: -8,
  gf: 1,
})

export const PHONE = s({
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

/** The far hand brings something to the lips, from the front, so the near arm leaves the face free. */
export const toLips = (who: Person, q: Pose, dx: number, dy: number): Pose => {
  const { mouth } = figure(who, q).joints
  return { ...q, ...far(mouth[0] + dx, mouth[1] + dy) }
}

/** Under the near arm. */
export const UNDER_ARM = (kind: Ball) =>
  `<g transform="translate(-6 0) scale(1.5)">${BALLS[kind]}</g>`

/** Bend, jump and land, over and over; `at` puts a group out of step. */
export const hopping = (hop: number, up: P, at: number, high: number) => {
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

export const ON_HIPS: P = { sn: -48, en: 100, sf: -30, ef: 92 }

/** An act by its usual people, or by others. */
export const enact = (a: Act, who?: readonly PersonId[]): Picture =>
  a.make(...(who ?? a.cast).map(person))
