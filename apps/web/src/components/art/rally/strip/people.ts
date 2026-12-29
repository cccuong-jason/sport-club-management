import { person } from '../../people'
import type { Person } from '../../body'

/*
 * Two sides need more people than the cast has. These play on the sign-in strip only: a cast body
 * each, with hair, clothes and colours of their own, so that nobody is seen twice in a round.
 */

/** Tennis: long legs, a cap. */
export const RETURNER: Person = {
  ...person('referee'),
  id: 'returner',
  tall: 0.98,
  skin: 0,
  hair: 'cap',
  kit: 'cream',
  cut: 'plain',
  below: 'navy',
  socks: 'low',
  shoes: 'trainers',
  shoe: 'lime',
  whistle: false,
}
/** Basketball: broad and low, in the other vest. */
export const DEFENDER: Person = {
  ...person('back'),
  id: 'defender',
  tall: 1.04,
  wide: 1.12,
  limb: 1.08,
  belly: 2,
  skin: 1,
  hair: 'curls',
  tone: undefined,
  headband: true,
  kit: 'sky',
  cut: 'plain',
  number: 31,
  top: 'vest',
  below: 'navy',
  socks: 'low',
  shoes: 'trainers',
  shoe: 'tomato',
}
/** Badminton: whoever gets the smash. */
export const LUNGER: Person = {
  ...person('winger'),
  id: 'lunger',
  tall: 0.96,
  head: 1,
  skin: 3,
  hair: 'short',
  headband: false,
  kit: 'sun',
  cut: 'half',
  below: 'navy',
  socks: 'low',
  shoes: 'trainers',
  shoe: 'cream',
}
/** Pickleball: seventy, and quick at the net. */
export const PARTNER: Person = {
  ...person('veteran'),
  id: 'partner',
  tall: 0.9,
  wide: 0.98,
  limb: 0.92,
  belly: 5,
  skin: 0,
  hair: 'bun',
  tone: 'grey',
  moustache: false,
  kit: 'tomato',
  cut: 'plain',
  bottom: 'trousers',
  below: 'cream',
  shoe: 'sun',
}
/** Volleyball: the one who digs, on the knee pads. */
export const LIBERO: Person = {
  ...person('winger'),
  id: 'libero',
  tall: 0.94,
  head: 1,
  skin: 0,
  hair: 'tail',
  tone: 'brown',
  headband: true,
  kit: 'tomato',
  cut: 'band',
  below: 'cream',
  socks: 'low',
  shoes: 'trainers',
  shoe: 'cream',
}
