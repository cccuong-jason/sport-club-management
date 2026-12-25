import type { ActId } from './acts'
import type { PersonId } from './people'
import type { SceneId } from './scenes'

/** Which picture a page shows, in words both sides understand: the server draws it, `load` moves it. */
export type Shown =
  | { scene: SceneId }
  | { act: ActId; who?: readonly PersonId[] }
  /** Somebody of the cast at the sport's own action. */
  | { sport: string | null; who: PersonId }
  | { stands: PersonId }

/** Acts of two or more. */
const TOGETHER: readonly ActId[] = ['highFive', 'cheer', 'carry', 'tea', 'handUp']
/** One person, who can stand in the box of a drawn kit. */
export const isOne = (s: Shown) =>
  'sport' in s || 'stands' in s || ('act' in s && !TOGETHER.includes(s.act))
