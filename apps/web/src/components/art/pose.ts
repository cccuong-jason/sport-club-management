/*
 * The art pack's poses. Angles in degrees, all measured from the ground's own vertical, so a pose
 * reads the same whatever the body does: 0 hangs down, 90 points forward, 180 points up. `lean`
 * the torso forward; `s`/`e` a shoulder and its elbow, `t`/`k` a thigh and its knee, `a` a foot, for
 * the near (n) and the far (f) side; `h` the height off the ground, `hd` the head's tilt.
 * A hand can also be sent to a place (`nx ny`, `fx fy`, on the ground's scale) by `gn` / `gf`, 0 to
 * 1; `wn` / `wf` turn what it holds. `spin` turns the wheels of a chair.
 */

const JOINTS = [
  'lean',
  'sn',
  'en',
  'sf',
  'ef',
  'tn',
  'kn',
  'tf',
  'kf',
  'an',
  'af',
  'h',
  'hd',
  'gn',
  'nx',
  'ny',
  'gf',
  'fx',
  'fy',
  'wn',
  'wf',
  'spin',
] as const
export type Pose = Record<(typeof JOINTS)[number], number>

const NONE = Object.fromEntries(JOINTS.map((j) => [j, 0])) as Pose

/** The near hand at a place, and the far one. */
export const near = (x: number, y: number) => ({ gn: 1, nx: x, ny: y })
export const far = (x: number, y: number) => ({ gf: 1, fx: x, fy: y })

export const pose = (over: Partial<Pose>, base: Pose = NONE): Pose => ({ ...base, ...over })

/** Weight on both feet, arms loose: where everything starts and ends. */
export const STAND = pose({
  lean: 5,
  sn: -14,
  en: 26,
  sf: 16,
  ef: 22,
  tn: -8,
  kn: 5,
  tf: 13,
  kf: 9,
  hd: -3,
})

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
export const mix = (a: number, b: number, k: number) => a + (b - a) * k
export const ease = (k: number) => k * k * (3 - 2 * k)

export function blend(a: Pose, b: Pose, k: number): Pose {
  const out = { ...a }
  for (const j of JOINTS) out[j] = mix(a[j], b[j], k)
  // A hand that is sent somewhere on one side only goes there straight, not from the ground's zero.
  if (!a.gn) [out.nx, out.ny] = [b.nx, b.ny]
  if (!b.gn) [out.nx, out.ny] = [a.nx, a.ny]
  if (!a.gf) [out.fx, out.fy] = [b.fx, b.fy]
  if (!b.gf) [out.fx, out.fy] = [a.fx, a.fy]
  return out
}

/** A key: from this second on, this pose; it is reached with an ease, or at an even speed. */
export type Key = readonly [at: number, pose: Pose, how?: 'line']

/** The pose at a moment of a list of keys. */
export function keyed(c: number, keys: readonly Key[]): Pose {
  let i = keys.length - 1
  while (i > 0 && keys[i]![0] > c) i--
  const [from, to] = [keys[i]!, keys[i + 1]]
  if (!to) return from[1]
  const k = clamp((c - from[0]) / (to[0] - from[0]))
  return blend(from[1], to[1], to[2] === 'line' ? k : ease(k))
}

/** One frame of a run; `phase` in radians, a stride every two pi. */
export function run(phase: number, over: Partial<Pose> = {}): Pose {
  const { sin, cos, abs, max, PI } = Math
  const leg = (f: number) => ({
    thigh: 18 + 50 * cos(f),
    knee: 20 + 92 * max(0, cos(f - 4.95)) ** 1.2,
    foot: mix(0, 34, clamp(-cos(f))),
  })
  const [n, f] = [leg(phase), leg(phase + PI)]
  return pose({
    lean: 24,
    sn: 4 - 54 * cos(phase),
    en: 84 + 14 * sin(phase),
    sf: 4 + 54 * cos(phase),
    ef: 84 - 14 * sin(phase),
    tn: n.thigh,
    kn: n.knee,
    an: n.foot,
    tf: f.thigh,
    kf: f.knee,
    af: f.foot,
    h: 9 * abs(sin(phase + 0.9)),
    hd: -14,
    ...over,
  })
}

/** One frame of a walk. */
export function walk(phase: number, over: Partial<Pose> = {}): Pose {
  const { cos, max, PI } = Math
  const leg = (f: number) => ({ thigh: 4 + 25 * cos(f), knee: 8 + 44 * max(0, cos(f - 4.95)) })
  const [n, f] = [leg(phase), leg(phase + PI)]
  return pose({
    lean: 7,
    sn: -26 * cos(phase),
    en: 24,
    sf: 26 * cos(phase),
    ef: 24,
    tn: n.thigh,
    kn: n.knee,
    an: 22 * max(0, -cos(phase + 0.5)),
    tf: f.thigh,
    kf: f.knee,
    af: 22 * max(0, cos(phase + 0.5)),
    hd: -4,
    ...over,
  })
}
