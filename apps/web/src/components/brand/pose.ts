/*
 * The player's poses (ADR 0061), angles in degrees: `lean` the torso forward; `s`/`e` a shoulder
 * and its elbow, `t`/`k` a thigh and its knee, `a` a foot, for the near (n) and the far (f) side;
 * `h` the height off the ground, `hd` the head's tilt. Pure, for the server and the lazy rig.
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
] as const
export type Pose = Record<(typeof JOINTS)[number], number>

const pose = (...v: number[]) => Object.fromEntries(JOINTS.map((j, i) => [j, v[i] ?? 0])) as Pose

export const POSES = {
  stand: pose(3, -26, 30, 14, 20, -9, 6, 11, 8, 0, 0, 0, 0),
  hips: pose(0, -46, 96, -30, 88, -13, 4, 14, 5, 0, 0, 0, 0),
  look: pose(9, -34, 40, 58, 98, -15, 10, 17, 14, 0, 0, 0, 8),
  // The kick: back, through the ball, and past it.
  wind: pose(-9, -66, 46, 70, 30, -46, 78, 14, 16, 26, 0, 0, 12),
  hit: pose(-13, 44, 34, -58, 34, 40, 14, -10, 14, 28, 0, 0, 16),
  through: pose(-17, 66, 24, -74, 26, 82, 12, -15, 6, 26, 22, 4, 14),
  // The jump smash.
  smashUp: pose(-20, -168, 92, 134, 16, -30, 74, 16, 58, 34, 28, 40, -22),
  smashHit: pose(4, 160, 10, 44, 80, -8, 58, 36, 62, 30, 20, 46, -14),
  smashDown: pose(26, 66, 16, -26, 76, -18, 30, 46, 30, 16, -6, 12, 0),
  // The jump shot.
  shotLow: pose(8, 64, 112, 58, 112, 36, 78, 44, 84, 0, 0, 0, -10),
  shotHigh: pose(-5, 150, 44, 138, 66, -4, 18, 10, 26, 44, 44, 46, -16),
  // The volleyball block: the same jump, both arms straight up.
  blockLow: pose(10, 40, 96, 52, 92, 36, 78, 44, 84, 0, 0, 0, -12),
  blockHigh: pose(-4, 172, 6, 158, 10, -10, 34, 12, 40, 44, 44, 52, -18),
  // The forehand.
  handBack: pose(8, -84, 28, 56, 44, -32, 22, 44, 50, 12, 0, 0, 0),
  handHit: pose(12, 72, 18, -20, 84, -38, 16, 38, 44, 30, 0, 0, 0),
  handUp: pose(4, 134, 74, -30, 70, -34, 20, 26, 26, 34, 0, 0, 0),
  // The table tennis topspin: low beside the table, a short brush up past the ear.
  loopBack: pose(15, -98, 26, 60, 62, -30, 40, 46, 58, 10, 0, 0, -10),
  loopHit: pose(12, 48, 62, 18, 96, -38, 46, 46, 60, 22, 0, 0, -8),
  loopUp: pose(8, 112, 96, -14, 92, -34, 32, 38, 46, 28, 0, 0, -2),
} satisfies Record<string, Pose>
export type PoseName = keyof typeof POSES

export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
export const mix = (a: number, b: number, k: number) => a + (b - a) * k
export const ease = (k: number) => k * k * (3 - 2 * k)

export function blend(a: Pose, b: Pose, k: number): Pose {
  const out = { ...a }
  for (const j of JOINTS) out[j] = mix(a[j], b[j], k)
  return out
}

/** One frame of the run; `phase` in radians, a full stride every two pi. */
export function run(phase: number): Pose {
  const { sin, cos, abs, max, PI } = Math
  const leg = (f: number) => ({
    thigh: 17 + 47 * cos(f),
    knee: 20 + 92 * max(0, cos(f - 4.95)) ** 1.2,
    foot: mix(0, 34, clamp(-cos(f))),
  })
  const [near, far] = [leg(phase), leg(phase + PI)]
  return {
    lean: 17,
    sn: -4 - 54 * cos(phase),
    en: 84 + 14 * sin(phase),
    sf: -4 + 54 * cos(phase),
    ef: 84 - 14 * sin(phase),
    tn: near.thigh,
    kn: near.knee,
    tf: far.thigh,
    kf: far.knee,
    an: near.foot,
    af: far.foot,
    h: 9 * abs(sin(phase + 0.9)),
    hd: -8,
  }
}

/** Holds each pose for `hold` of its seconds, then eases to the next one; round and round. */
export function cycle(
  t: number,
  steps: readonly (readonly [pose: PoseName, seconds: number, hold: number])[],
): Pose {
  let left = t % steps.reduce((n, [, s]) => n + s, 0)
  for (const [i, [name, seconds, hold]] of steps.entries()) {
    if (left < seconds)
      return blend(
        POSES[name],
        POSES[steps[(i + 1) % steps.length]![0]],
        ease(clamp((left / seconds - hold) / (1 - hold))),
      )
    left -= seconds
  }
  return POSES[steps[0]![0]]
}
