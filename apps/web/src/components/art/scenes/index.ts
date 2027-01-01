import { bench } from './bench'
import { approval } from './approval'
import { full } from './full'
import { joined } from './joined'
import { won } from './won'
import { lost } from './lost'
import { error } from './error'
import { locating } from './locating'
import { opening } from './opening'
import { loading } from './loading'

/* One picture per moment of the app, for the server, the gallery and the tests. */
export const SCENES = {
  bench,
  approval,
  full,
  joined,
  won,
  lost,
  error,
  locating,
  opening,
  loading,
}
export type SceneId = keyof typeof SCENES
