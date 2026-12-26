import { enact } from './acting'
import { push } from './acts/push'
import { shoot } from './acts/shoot'
import type { Picture } from './draw'
import { person, type PersonId } from './people'
import { portrait } from './portrait'
import { sportAct } from './sport'

/** Somebody at a sport's own action, their way; without one they stand as they do. */
export function inAction(sport: string | null, who: PersonId): Picture {
  if (person(who).chair) return enact(sport === 'basketball' ? shoot : push, [who])
  return (sport && sportAct(sport, person(who))) || portrait(who)
}
