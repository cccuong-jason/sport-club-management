import { play } from '../../src/components/art/play'
import { PICTURES } from './moving'

/** The gallery's own switches; the pictures are moved by the app's code. */
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
let stops: (() => void)[] = []
const start = () => {
  stops = [...document.querySelectorAll<SVGSVGElement>('svg[data-picture]')].map((el) =>
    play(el, PICTURES[el.dataset.picture!]!()),
  )
}
const motion = document.getElementById('motion')!
const say = () => (motion.textContent = stops.length ? 'Stop the motion' : 'Play the motion')
motion.onclick = () => {
  if (stops.length) {
    stops.forEach((s) => s())
    stops = []
  } else start()
  say()
}
document.getElementById('theme')!.onclick = () => document.documentElement.classList.toggle('dark')
if (!reduce.matches) start()
say()
