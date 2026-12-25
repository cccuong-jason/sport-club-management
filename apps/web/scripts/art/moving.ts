import { ACTS, perform, sportAct, type ActId } from '../../src/components/art/acts'
import type { Picture } from '../../src/components/art/draw'
import { PEOPLE } from '../../src/components/art/people'
import { SCENES, type SceneId } from '../../src/components/art/scenes'

/** Every picture of the gallery by its key: the page draws it, the player in the page moves it. */
export const PICTURES: Record<string, () => Picture> = {
  ...Object.fromEntries(
    (Object.keys(ACTS) as ActId[]).map((id) => [`act:${id}`, () => perform(id)]),
  ),
  ...Object.fromEntries(
    (Object.keys(SCENES) as SceneId[]).map((id) => [`scene:${id}`, SCENES[id]]),
  ),
  ...Object.fromEntries(
    (
      [
        ['football', 'winger'],
        ['badminton', 'smasher'],
        ['badminton', 'veteran'],
        ['basketball', 'centre'],
        ['volleyball', 'setter'],
        ['pickleball', 'student'],
        ['tennis', 'runner'],
        ['table_tennis', 'back'],
      ] as const
    ).map(([sport, who]) => [`sport:${sport} ${who}`, () => sportAct(sport, PEOPLE[who])!]),
  ),
}
