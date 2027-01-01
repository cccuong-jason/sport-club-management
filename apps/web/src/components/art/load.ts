import { enact, type Act } from './acting'
import type { Picture } from './draw'
import type { Shown } from './shown'

/*
 * The same picture in the browser, with nothing but its own act: a page loads what it shows. Only
 * what the app shows moving is listed; anything else stays the still picture the server drew.
 */

const SCENES: Partial<Record<string, () => Promise<Picture>>> = {
  bench: () => import('./scenes/bench').then((m) => m.bench()),
  locating: () =>
    import(/* webpackChunkName: "seek" */ './scenes/locating').then((m) => m.locating()),
  error: () => import(/* webpackChunkName: "lost" */ './scenes/error').then((m) => m.error()),
}
const ACTS: Partial<Record<string, () => Promise<Act>>> = {
  wave: () => import(/* webpackChunkName: "together" */ './acts/wave').then((m) => m.wave),
  run: () => import(/* webpackChunkName: "together" */ './acts/run').then((m) => m.run),
  phone: () => import(/* webpackChunkName: "together" */ './acts/phone').then((m) => m.phone),
  highFive: () =>
    import(/* webpackChunkName: "together" */ './acts/highFive').then((m) => m.highFive),
  carry: () => import(/* webpackChunkName: "together" */ './acts/carry').then((m) => m.carry),
}

export async function load(s: Shown): Promise<Picture | null> {
  if ('scene' in s) return (await SCENES[s.scene]?.()) ?? null
  if ('act' in s) {
    const act = await ACTS[s.act]?.()
    return act ? enact(act, s.who) : null
  }
  if ('sport' in s) return (await import('./in-action')).inAction(s.sport, s.who)
  return null
}
