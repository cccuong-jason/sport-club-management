import {
  s,
  ball,
  solo,
  toLips,
  UNDER_ARM,
  CHAIR,
  WHISTLING,
  PHONE,
  ON_HIPS,
  type P,
} from './acting'
import { type Actor, type Picture } from './draw'
import { person, type PersonId } from './people'
import { STAND, far, near } from './pose'
import { type Ball } from './things/balls'
import { HELD, RACKET_BAG } from './things/held'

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
