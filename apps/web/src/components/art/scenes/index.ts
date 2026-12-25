import { bench } from './bench'
import { noGames } from './noGames'
import { quiet } from './quiet'
import { approval } from './approval'
import { full } from './full'
import { joined } from './joined'
import { cancelled } from './cancelled'
import { rain } from './rain'
import { won } from './won'
import { lost } from './lost'
import { notFound } from './notFound'
import { error } from './error'
import { offline } from './offline'
import { locating } from './locating'
import { opening } from './opening'
import { teamIdle } from './teamIdle'
import { loading } from './loading'

/* One picture per moment of the app, for the server, the gallery and the tests. */
export const SCENES = {
  bench,
  noGames,
  quiet,
  approval,
  full,
  joined,
  cancelled,
  rain,
  won,
  lost,
  notFound,
  error,
  offline,
  locating,
  opening,
  teamIdle,
  loading,
}
export type SceneId = keyof typeof SCENES
