import { load } from './load'
import { play } from './play'
import type { Shown } from './shown'

/** Loads what moves a drawn picture and moves it. Its own chunk (ArtWake, LazyArt). */
export async function animate(svg: SVGSVGElement, shown: Shown, after = 0) {
  const pic = await load(shown)
  return pic ? play(svg, pic, after) : undefined
}
export { load } from './load'
export { markup } from './draw'
