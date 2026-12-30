import { frameOf, type Frame, type Point } from './figure'
import { POSES, blend, clamp, cycle, ease, mix, run, type Pose, type PoseName } from './pose'

/*
 * What a player does (ADR 0061): one action per sport, as functions of seconds, and the quiet
 * states around it. The still picture is one moment of the action (`poster`).
 */

export type BallKind =
  'football' | 'basketball' | 'shuttle' | 'pickle' | 'tennis' | 'volleyball' | 'small'
export type PropKind = 'racket' | 'paddle' | 'round' | 'bat'

export type BallAt = { at: Point; turn: number; show: number }

export type Action = {
  /** One go, ending in `stand`. */
  seconds: number
  /** The moment the still picture shows. */
  poster: number
  /** When boot, racket or hand meets the ball. */
  impact: number
  pose: (c: number) => Pose
  ball: BallKind
  ballAt: (c: number, f: Frame) => BallAt
  prop?: PropKind
  /** Where the ball waits between goes; nowhere without it. */
  rest?: Point
  /** From where the trail comes: the boot, or this far beyond the hand. */
  tip: 'toe' | number
  trail: { from: number; to: number; width: number }
}

const step = (a: PoseName, b: PoseName, k: number) => blend(POSES[a], POSES[b], ease(clamp(k)))
const line = (a: PoseName, b: PoseName, k: number) => blend(POSES[a], POSES[b], clamp(k))
const away = (f: number) => (f < 1 ? 1 : 0)

/** The middle of what is held, `reach` beyond the hand. */
function beyond(f: Pick<Frame, 'hand' | 'grip'>, reach: number): Point {
  const angle = (f.grip * Math.PI) / 180
  return [f.hand[0] + Math.sin(angle) * reach, f.hand[1] + Math.cos(angle) * reach]
}
/** Where the trail comes from in this frame. */
export const tipOf = (a: Action, f: Frame): Point => (a.tip === 'toe' ? f.toe : beyond(f, a.tip))
/** Where a pose has its hand or racket: the ball is met there, whatever the pose becomes. */
const meets = (pose: Pose, reach: number) => beyond(frameOf(pose), reach)

const kick: Action = {
  seconds: 2.4,
  poster: 0.6,
  impact: 0.72,
  pose: (c) =>
    c < 0.6
      ? step('stand', 'wind', c / 0.6)
      : c < 0.74
        ? line('wind', 'hit', (c - 0.6) / 0.14)
        : c < 0.95
          ? step('hit', 'through', (c - 0.74) / 0.21)
          : step('through', 'stand', (c - 1.15) / 0.6),
  ball: 'football',
  ballAt: (c) => {
    if (c < 0.72) return { at: [56, -14], turn: 0, show: clamp(c * 4) }
    const f = (c - 0.72) / 0.5
    return { at: [56 + f * 230, -14 - f * 190], turn: f * 600, show: away(f) }
  },
  rest: [56, -14],
  tip: 'toe',
  trail: { from: 0.56, to: 0.94, width: 20 },
}

const SMASHED = meets(POSES.smashHit, 57)
const smash: Action = {
  seconds: 2.4,
  poster: 0.7,
  impact: 0.86,
  pose: (c) =>
    c < 0.55
      ? step('stand', 'smashUp', c / 0.55)
      : c < 0.72
        ? POSES.smashUp
        : c < 0.86
          ? line('smashUp', 'smashHit', (c - 0.72) / 0.14)
          : c < 1.02
            ? line('smashHit', 'smashDown', (c - 0.86) / 0.16)
            : step('smashDown', 'stand', (c - 1.15) / 0.6),
  ball: 'shuttle',
  ballAt: (c) => {
    const k = c / 0.86
    if (k < 1)
      return {
        at: [mix(SMASHED[0] + 100, SMASHED[0], k), mix(SMASHED[1] - 40, SMASHED[1], k * k)],
        turn: 150,
        show: clamp(c * 3),
      }
    const f = (c - 0.86) / 0.3
    return { at: [SMASHED[0] + f * 200, SMASHED[1] + f * 256], turn: 53, show: away(f) }
  },
  prop: 'racket',
  tip: 57,
  trail: { from: 0.72, to: 1.04, width: 26 },
}

const held = (hand: Point): Point => [hand[0] + 6, hand[1] - 12]
const RELEASED = held(frameOf(POSES.shotHigh).hand)
const shot: Action = {
  seconds: 2.5,
  poster: 0.98,
  impact: 1.02,
  pose: (c) =>
    c < 0.6
      ? step('stand', 'shotLow', c / 0.6)
      : c < 1.05
        ? step('shotLow', 'shotHigh', (c - 0.68) / 0.32)
        : c < 1.25
          ? POSES.shotHigh
          : step('shotHigh', 'stand', (c - 1.25) / 0.5),
  ball: 'basketball',
  ballAt: (c, f) => {
    const k = (c - 1.02) / 0.6
    if (k < 0) return { at: held(f.hand), turn: 0, show: clamp(c * 3) }
    return {
      at: [RELEASED[0] + k * 150, RELEASED[1] - 90 * k + 90 * k * k],
      turn: k * -300,
      show: away(k),
    }
  },
  tip: 0,
  trail: { from: 0.72, to: 1, width: 18 },
}

const BLOCKED = meets(POSES.blockHigh, 18)
const block: Action = {
  seconds: 2.4,
  poster: 0.94,
  impact: 0.96,
  pose: (c) =>
    c < 0.55
      ? step('stand', 'blockLow', c / 0.55)
      : c < 1.15
        ? step('blockLow', 'blockHigh', (c - 0.62) / 0.3)
        : step('blockHigh', 'stand', (c - 1.15) / 0.55),
  ball: 'volleyball',
  ballAt: (c) => {
    const k = c / 0.96
    if (k < 1)
      return {
        at: [mix(BLOCKED[0] + 170, BLOCKED[0], k), mix(BLOCKED[1] + 90, BLOCKED[1], k)],
        turn: k * 200,
        show: clamp(c * 3),
      }
    const f = (c - 0.96) / 0.5
    return {
      at: [BLOCKED[0] + f * 200, BLOCKED[1] + f * 40 + f * f * 120],
      turn: 200 + f * 300,
      show: away(f),
    }
  },
  tip: 4,
  trail: { from: 0.68, to: 0.94, width: 18 },
}

const forehand = (ball: BallKind, prop: PropKind, tip: number): Action => {
  const swing = (c: number) => step('handBack', 'handHit', (c - 0.6) / 0.25)
  const met = meets(swing(0.82), tip)
  return {
    seconds: 2.1,
    poster: 0.6,
    impact: 0.82,
    pose: (c) =>
      c < 0.6
        ? step('stand', 'handBack', c / 0.6)
        : c < 0.85
          ? swing(c)
          : c < 1.1
            ? step('handHit', 'handUp', (c - 0.85) / 0.25)
            : step('handUp', 'stand', (c - 1.2) / 0.6),
    ball,
    ballAt: (c) => {
      const k = c / 0.82
      if (k < 1)
        return {
          at: [mix(met[0] + 80, met[0], k), mix(met[1] - 57, met[1], k * k)],
          turn: 0,
          show: clamp(c * 4),
        }
      const f = (c - 0.82) / 0.4
      return { at: [met[0] + f * 150, met[1] - f * 85], turn: f * 200, show: away(f) }
    },
    prop,
    tip,
    trail: { from: 0.62, to: 1.05, width: 18 },
  }
}

const SPUN = meets(POSES.loopHit, 22)
/** Table tennis: the small ball comes flat over the table and leaves dipping. */
const topspin: Action = {
  seconds: 2,
  poster: 0.68,
  impact: 0.8,
  pose: (c) =>
    c < 0.55
      ? step('stand', 'loopBack', c / 0.55)
      : c < 0.66
        ? POSES.loopBack
        : c < 0.8
          ? line('loopBack', 'loopHit', (c - 0.66) / 0.14)
          : c < 0.96
            ? line('loopHit', 'loopUp', (c - 0.8) / 0.16)
            : step('loopUp', 'stand', (c - 1.15) / 0.55),
  ball: 'small',
  ballAt: (c) => {
    const k = c / 0.8
    if (k < 1)
      return {
        // It bounces once on its way.
        at: [
          mix(SPUN[0] + 130, SPUN[0], k),
          SPUN[1] + (k < 0.6 ? mix(-34, 30, (k / 0.6) ** 2) : mix(30, 0, (k - 0.6) / 0.4)),
        ],
        turn: 0,
        show: clamp(c * 4),
      }
    const f = (c - 0.8) / 0.38
    return {
      at: [SPUN[0] + f * 190, SPUN[1] - 50 * f + 84 * f * f],
      turn: f * 500,
      show: away(f),
    }
  },
  prop: 'bat',
  tip: 22,
  trail: { from: 0.64, to: 0.98, width: 16 },
}

/** By the sport's id in core. A sport without one stands and looks for the game. */
const ACTIONS: Partial<Record<string, Action>> = {
  football: kick,
  futsal: kick,
  badminton: smash,
  basketball: shot,
  volleyball: block,
  pickleball: forehand('pickle', 'paddle', 33),
  tennis: forehand('tennis', 'round', 52),
  table_tennis: topspin,
}
export const actionOf = (sport: string | null): Action | null =>
  (sport !== null && ACTIONS[sport]) || null

/** Which moment of its action a still player shows: about to, just done it, or getting there. */
export type Moment = 0 | 1 | 2
export const momentOf = (a: Action, m: Moment = 0) =>
  [a.poster, a.impact + 0.08, a.poster * 0.55][m]!

/** `play` is the sport's action; the others are the states of a page. */
export type Move = 'play' | 'look' | 'run' | 'stand' | 'ready' | 'reach'

/** Held poses, never animated: low and waiting, and an arm up in a light step. */
const HELD: Partial<Record<Move, Pose>> = {
  stand: POSES.stand,
  ready: POSES.blockLow,
  reach: POSES.handUp,
}

/** The calm between two goes. */
export const restPose = (t: number) =>
  cycle(t, [
    ['stand', 2.2, 0.6],
    ['hips', 2.8, 0.7],
  ])
export const lookPose = (t: number) =>
  cycle(t, [
    ['look', 2.2, 0.75],
    ['hips', 1.6, 0.7],
    ['stand', 1.2, 0.6],
  ])
export const runPose = (t: number) => run(t * 15)

/** The still picture of a move. */
export function stillPose(move: Move, sport: string | null, moment?: Moment): Pose {
  const action = move === 'play' ? actionOf(sport) : null
  if (action) return action.pose(momentOf(action, moment))
  return move === 'run' ? runPose(0.03) : (HELD[move] ?? POSES.look)
}
