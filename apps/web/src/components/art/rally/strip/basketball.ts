import { keys, s } from '../../acting'
import { person } from '../../people'
import { clamp, ease } from '../../pose'
import { ground, hall } from '../court'
import { arc, HOLD, player, type Play, type Point } from '../play'
import { p } from '../../things/markup'
import { DEFENDER } from './people'

/* A crossover: low past the defender with two bounces, and a long pass out of the step. */

const ARRIVE = 0.95
const CROSS = 1.36
const TAKE = 1.74
const CONTACT = 2.02

const WAIT = s({
  lean: 36,
  tn: 56,
  kn: 92,
  tf: 18,
  kf: 76,
  sn: 30,
  en: 60,
  sf: 50,
  ef: 50,
  hd: -24,
})
/** The near hand low on the ball. */
const DRIBBLE = s({
  lean: 40,
  tn: 6,
  kn: 72,
  tf: 56,
  kf: 88,
  sn: 24,
  en: 16,
  sf: 60,
  ef: 60,
  hd: -26,
})
/** Wide apart, the ball under the front leg from hand to hand. */
const CROSSED = s({
  lean: 42,
  tn: -36,
  kn: 40,
  an: 36,
  tf: 70,
  kf: 82,
  sn: -20,
  en: 30,
  sf: 34,
  ef: 10,
  hd: -34,
})
const TAKEN = s({
  lean: 38,
  tn: 40,
  kn: 80,
  tf: -28,
  kf: 40,
  af: 30,
  sn: -40,
  en: 60,
  sf: 16,
  ef: 88,
  hd: -20,
})
const PASS = s({
  lean: 22,
  tn: 70,
  kn: 70,
  tf: -44,
  kf: 20,
  af: 44,
  sn: -60,
  en: 40,
  sf: 134,
  ef: 4,
  hd: -12,
})
const PASSED = s({ sf: 96, sn: -70, lean: 30 }, PASS)

/** Low, with arms as wide as they go. */
const GUARD = s({
  lean: 30,
  tn: 60,
  kn: 98,
  tf: 30,
  kf: 86,
  sn: -46,
  en: 20,
  sf: 92,
  ef: 16,
  hd: -22,
})
const REACH = s({
  lean: 64,
  tn: 70,
  kn: 96,
  tf: -22,
  kf: 50,
  af: 34,
  sn: -60,
  en: 24,
  sf: 66,
  ef: 8,
  hd: -40,
})
const BEATEN = s({ lean: 54, sn: -80, sf: 30, ef: 30, hd: -50 }, REACH)

export function basketball(): Play {
  const attacker = player({
    who: person('centre'),
    x: -128,
    open: true,
    go: (c) => 30 * ease(clamp((c - ARRIVE) / (CONTACT - ARRIVE))),
    pose: keys(
      [0, WAIT],
      [ARRIVE - 0.1, WAIT],
      [ARRIVE, DRIBBLE],
      [ARRIVE + 0.1, DRIBBLE],
      [CROSS, CROSSED],
      [CROSS + 0.08, CROSSED],
      [TAKE, TAKEN],
      [CONTACT - 0.1, TAKEN],
      [CONTACT, PASS, 'line'],
      [CONTACT + HOLD, PASS],
      [CONTACT + HOLD + 0.3, PASSED],
    ),
  })
  const defender = player({
    who: DEFENDER,
    x: 136,
    flip: true,
    open: 'spread',
    pose: keys(
      [0, GUARD],
      [CROSS - 0.1, GUARD],
      [CROSS + 0.2, REACH],
      [TAKE, REACH],
      [CONTACT + 0.1, BEATEN],
    ),
  })
  const nearHand = (c: number) => attacker.tip(c, 22)
  const farHand = (c: number) =>
    attacker.joints(c, (j) => [j.handFar[0] + 8, j.handFar[1] + 16] as const)
  const palm = (c: number) =>
    attacker.joints(c, (j) => [j.handFar[0] + 20, j.handFar[1] - 2] as const)
  const on = (x: number): Point => [x, -19]
  const start = nearHand(ARRIVE + 0.06)
  const taken = farHand(CROSS + 0.06)
  const mid = (a: Point, b: Point) => on((a[0] + b[0]) / 2)
  const again = palm(TAKE)
  const [b1, b2] = [mid(start, taken), mid(taken, again)]
  const [t1, t2] = [ARRIVE + 0.21, CROSS + 0.22]
  const ways = [
    [ARRIVE + 0.06, nearHand],
    [t1, arc(start, b1, 0, ARRIVE + 0.06, t1)],
    [CROSS, arc(b1, farHand(CROSS), 0, t1, CROSS)],
    [CROSS + 0.06, farHand],
    [t2, arc(taken, b2, 0, CROSS + 0.06, t2)],
    [TAKE, arc(b2, again, 0, t2, TAKE)],
    [CONTACT, palm],
  ] as const
  const g = ground(-74, 40)
  const [hx, hy] = [166, -150]
  return {
    sport: 'basketball',
    goes: 1,
    ball: 'basketball',
    size: 1.2,
    cam: { x: 0, on: 0.5, w: 438, h: 214 },
    wall: '--court-futsal',
    floor: '--kit-cream-dark',
    court:
      hall(-74, 60) +
      p(
        'r-paint',
        g.line([-3000, 0.5], [3000, 0.5]) + g.area([20, 0.5], [190, 0.5], [230, 0.95], [-20, 0.95]),
      ) +
      // The basket, far behind.
      p('r-pole', `M${hx - 4} -40V${hy}H${hx + 4}V-40Z`) +
      p('f-white', `M${hx - 34} ${hy + 8}V${hy - 40}H${hx + 34}V${hy + 8}Z`) +
      p('s-tomato mid', `M${hx - 12} ${hy - 4}V${hy - 24}H${hx + 12}V${hy - 4}`) +
      p(
        's-white thin',
        `M${hx - 13} ${hy + 4}L${hx - 7} ${hy + 26}M${hx + 13} ${hy + 4}L${hx + 7} ${hy + 26}M${hx - 5} ${hy + 4}L${hx + 7} ${hy + 26}M${hx + 5} ${hy + 4}L${hx - 7} ${hy + 26}`,
      ) +
      p('s-tomato mid', `M${hx - 14} ${hy + 3}H${hx + 14}`),
    layers: [defender.layer, attacker.layer],
    arrive: ARRIVE,
    contact: CONTACT,
    fly: (c) => ({
      at: (ways.find(([to]) => c <= to) ?? ways[6])[1](c),
      turn: (c - ARRIVE) * 200,
    }),
    enter: [-40, 300],
    leave: [620, -120],
  }
}
