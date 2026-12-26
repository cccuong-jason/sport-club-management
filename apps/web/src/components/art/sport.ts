import { actionOf } from '../brand/moves'
import type { Pose as BrandPose } from '../brand/pose'
import { s, ball, solo } from './acting'
import { type Person } from './body'
import { type Picture } from './draw'
import { type Pose } from './pose'
import { HELD } from './things/held'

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
