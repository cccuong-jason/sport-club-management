import { CourtThing } from '@/components/art/CourtThing'
import { Drawn, PERSON_VIEW } from '@/components/art/Drawn'
import { still, type Picture } from '@/components/art/draw'
import { BALLS } from '@/components/art/things/balls'
import { goal } from '@/components/art/things/goal'
import { HELD, type HeldThing } from '@/components/art/things/held'
import { p } from '@/components/art/things/markup'
import { VOLLEYBALL } from './volleyball'

const net =
  p(
    's-white mid',
    'M-90 -118H90M-90 -92H90M-90 -66H90M-60 -140V-50M-30 -140V-50M0 -140V-50M30 -140V-50M60 -140V-50',
  ) +
  p('f-white', 'M-92 -148H92V-136H-92Z') +
  p('f-tomato', 'M-100 0V-156H-90V0ZM90 0V-156H100V0Z')

const bat = (colour: string) =>
  p('f-sun', 'M-7 -8H7L9 44H-9Z') +
  p('sh', 'M-7 -8H-1L0 44H-9Z') +
  p(colour, 'M-34 -58L-20 -82H20L34 -58V-28L18 -6H-18L-34 -28Z') +
  p('sh', 'M-34 -58L-20 -82L-4 -6H-18L-34 -28Z')

/** Two of them side by side, the heads apart; the grips light, for a dark ground. */
const pair = (held: HeldThing, size: number, lean: number, second = HELD[held]) =>
  [HELD[held], second].map((m, i) => {
    const side = i ? 1 : -1
    return still(
      m.replace('s-ink', 's-cream'),
      `translate(${side * 14} -34) rotate(${180 + side * lean}) scale(${size})`,
    )
  })

/** Both games are played at it. */
const atGoal = [
  still(goal.m, 'translate(0 -52) scale(1.25)'),
  still(BALLS.football, 'translate(62 -70) scale(1.7)'),
]

const OWN: Partial<Record<string, Picture['layers']>> = {
  volleyball: [still(net), still(VOLLEYBALL, 'translate(34 -178) scale(1.7)')],
  football: atGoal,
  futsal: atGoal,
  badminton: [
    ...pair('racket', 2.1, 24),
    still(BALLS.shuttle, 'translate(0 -204) rotate(90) scale(1.5)'),
  ],
  tennis: [...pair('round', 2.3, 30), still(BALLS.tennis, 'translate(0 -198) scale(1.5)')],
  pickleball: [
    ...pair('paddle', 2.6, 26, HELD.paddle.replace('f-tomato', 'f-sky')),
    still(BALLS.pickle, 'translate(0 -198) scale(1.5)'),
  ],
  table_tennis: [
    still(bat('f-tomato'), 'translate(-30 -56) rotate(-24) scale(1.25)'),
    still(bat('f-sky'), 'translate(34 -56) rotate(24) scale(1.25)'),
    still(BALLS.small, 'translate(2 -186) scale(1.7)'),
  ],
}

/** What a sport is played with, where a card has no skills to draw; never a person. */
export function SportThing({ sport }: { sport: string }) {
  const layers = OWN[sport]
  return layers ? (
    <Drawn one pic={{ view: PERSON_VIEW, seconds: 1, poster: 0, layers }} />
  ) : (
    <CourtThing id={sport} sport={sport} />
  )
}
