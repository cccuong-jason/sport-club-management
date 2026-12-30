import { CourtThing } from '@/components/art/CourtThing'
import { Drawn, PERSON_VIEW } from '@/components/art/Drawn'
import { still, type Picture } from '@/components/art/draw'
import { BALLS } from '@/components/art/things/balls'
import { p } from '@/components/art/things/markup'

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

const OWN: Partial<Record<string, Picture['layers']>> = {
  volleyball: [still(net), still(BALLS.volleyball, 'translate(34 -178) scale(1.7)')],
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
