import { frameOf } from './figure'
import { ASK, ASK_DOT, numberPaths, shirtName } from './marks'
import {
  actionOf,
  momentOf,
  stillPose,
  type BallKind,
  type Moment,
  type Move,
  type PropKind,
} from './moves'

/*
 * One still picture of a player as SVG markup (ADR 0061). `data-p` names the parts the lazy rig
 * moves; the classes take their colours from styles/player.css. The body is always drawn: whether
 * it shows is `data-wear` on the <svg>, so putting somebody in the kit changes no markup.
 */

const { cos, sin, PI } = Math
const polar = (angle: number, r: number) =>
  `${(cos(angle) * r).toFixed(1)} ${(sin(angle) * r).toFixed(1)}`
const FIVE = [0, 1, 2, 3, 4].map((i) => -PI / 2 + i * PI * 0.4)

/** Every ball about 13 in radius. */
const BALLS: Record<BallKind, string> = {
  football: `<circle r="13" class="b-white"/><path class="b-ink" d="M${FIVE.map((a) => polar(a, 5.5)).join('L')}Z${FIVE.map((a) => `M${polar(a - 0.32, 13)}L${polar(a, 9.1)}L${polar(a + 0.32, 13)}Z`).join('')}"/><path class="b-line" d="${FIVE.map((a) => `M${polar(a, 5.2)}L${polar(a, 9.8)}`).join('')}"/>`,
  basketball:
    '<circle r="15" class="b-orange"/><path class="b-line" d="M-15 0H15M0 -15V15M-10.8 -10.5Q0 0 -10.8 10.5M10.8 -10.5Q0 0 10.8 10.5"/>',
  shuttle:
    '<path class="b-white" d="M3 -5L-20 -11V11L3 5Z"/><path class="b-line" d="M3 -2L-20 -4M3 2L-20 4M-12 -9V9"/><path class="b-red" d="M2 -6H7A6 6 0 0 1 7 6H2Z"/>',
  pickle:
    '<circle r="10" class="b-lime"/><path class="b-dots" d="M-4 -3V-3M3 -5V-5M5 2V2M-2 4V4M0 -.5V-.5"/>',
  tennis:
    '<circle r="9.5" class="b-lime"/><path class="b-seam" d="M-7.5 -5.6Q0 0 -7.5 5.6M7.5 -5.6Q0 0 7.5 5.6"/>',
  volleyball:
    '<circle r="14" class="b-white"/><path class="b-line" d="M0 0L0 -14M0 0L12.1 7M0 0L-12.1 7M-5 -13Q-3 -4 -12.6 3.6M13.5 -2.4Q4 -1 3 14M-8.4 11.2Q0 8 8.4 11.2"/>',
  small: '<circle r="6" class="b-white"/>',
}

const PROPS: Record<PropKind, string> = {
  racket:
    '<path class="r-grip" stroke-width="3.4" d="M0 -4V42"/><ellipse class="r-frame" cy="58" rx="13" ry="17"/><path class="r-net" d="M-8 46V70M0 42V74M8 46V70M-12 52H12M-13 60H13M-10 68H10"/>',
  paddle:
    '<path class="r-grip" stroke-width="6" d="M0 -5V16"/><path class="r-face" d="M-13 24L-7 15H7L13 24V46L7 53H-7L-13 46Z"/>',
  round:
    '<path class="r-grip" stroke-width="4.6" d="M0 -5V24"/><ellipse class="r-frame" cy="46" rx="17" ry="21"/><path class="r-net" d="M-10 30V62M-3.5 26V66M3.5 26V66M10 30V62M-16 38H16M-17 46H17M-16 54H16"/>',
  bat: '<path class="r-grip" stroke-width="5.4" d="M0 -5V10"/><circle class="r-face" cy="23" r="13.5"/>',
}

const HEAD =
  'M-12 -6C-13 -20 -4 -25 5 -23C14 -21 16 -13 14.5 -4L16.5 2L13.5 4C13 11 9 14 3 13C-5 12 -11 6 -12 -6Z'
const HAIR =
  'M-14 0C-18 -20 -8 -30 6 -28C15 -27 18 -20 15 -14C8 -17 2 -16 -2 -13C-3 -9 -3 -6 -6 -5L-8 3C-11 4 -13 3 -14 0Z'
const TAIL = 'M-10 -19C-22 -26 -34 -16 -36 2C-28 -6 -22 -6 -12 -8Z'

export type FigureOptions = {
  move: Move
  sport: string | null
  /** A ponytail; short hair otherwise. */
  tail?: boolean
  number: number
  /** Somebody's name on the chest, instead of the question mark and the number. */
  name?: string
  /** Another moment of the action than its poster. */
  moment?: Moment
}

/** The markup is set as HTML, and a name is anything a person types. */
const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => ENTITIES[c]!)

const SHARDS = Array.from(
  { length: 9 },
  (_, i) =>
    `<path data-p="shard${i}" class="${i % 3 ? 'p-sun' : 'p-cream'}" d="M0 0L18 -4L44 0L18 4Z" opacity="0"/>`,
).join('')
const RUSH = [0, 1, 2, 3]
  .map((i) => `<path data-p="rush${i}" d="M0 ${-172 + i * 36}H-70"/>`)
  .join('')

export function figureMarkup({
  move,
  sport,
  tail = false,
  number,
  name = '',
  moment,
}: FigureOptions): string {
  const { d, at, ...rest } = frameOf(stillPose(move, sport, moment))
  const action = move === 'play' ? actionOf(sport) : null
  /** `body` parts show only once somebody wears the kit. */
  const p = (name: string, className: string) =>
    `<path data-p="${name}" class="${className}" d="${d[name]}"/>`
  const leg = (s: 'n' | 'f') =>
    p(`${s}Leg`, `p-skin body ${s}`) +
    p(`${s}Sock`, `p-sock ${s}`) +
    p(`${s}Band`, `p-trim ${s}`) +
    p(`${s}Boot`, `p-boot ${s}`) +
    p(`${s}Sole`, 'p-sole') +
    p(`${s}Shorts`, `p-shorts ${s}`) +
    p(`${s}Stripe`, `p-trim ${s}`)
  const arm = (s: 'n' | 'f') =>
    p(`${s}Arm`, `p-skin body ${s}`) +
    `<circle data-p="${s}Hand" r="6.2" class="p-hand body ${s}" transform="${at[`${s}Hand`]}"/>` +
    p(`${s}Sleeve`, `p-shirt ${s}`) +
    (s === 'n' ? p('nFold', 'p-fold') : '') +
    p(`${s}Cuff`, 'p-mark') +
    p(`${s}Wrist`, `p-wrist ${s}`)
  const ball = action?.ballAt(momentOf(action, moment), { d, at, ...rest })
  const own = shirtName(name)
  const digits = numberPaths(number)
    .map((c) => `<path transform="translate(${c.x} -28)" d="${c.d}"/>`)
    .join('')
  return (
    (move === 'run' ? `<g class="p-rush">${RUSH}</g>` : '') +
    (action ? `<g data-p="shards">${SHARDS}</g><path data-p="trail" class="p-trail"/>` : '') +
    `<g data-p="body" transform="${at.body}">` +
    arm('f') +
    leg('f') +
    p('neck', 'p-neck body') +
    `<g data-p="head" class="body" transform="${at.head}"><path class="p-face" d="${HEAD}"/><path class="p-hair" d="${HAIR}"/>${
      tail ? `<path data-p="tail" class="p-hair" d="${TAIL}" transform="${at.tail}"/>` : ''
    }</g>` +
    leg('n') +
    p('inside', 'p-inside') +
    p('shirt', 'p-shirt') +
    p('shade', 'p-fold') +
    p('light', 'p-light') +
    `<g data-p="chest" class="p-chest" transform="${at.chest}">${
      own
        ? `<text class="p-name" x="4.5" y="${(own.size * 0.36 - 15).toFixed(1)}" font-size="${own.size}">${escaped(own.text)}</text>`
        : `<g class="p-ask" transform="scale(.7) translate(-50 -81.5)"><path d="${ASK}"/><path d="${ASK_DOT}"/></g><g class="p-number">${digits}</g>`
    }</g>` +
    p('collar', 'p-collar') +
    (action?.prop ? `<g data-p="prop" transform="${at.prop}">${PROPS[action.prop]}</g>` : '') +
    arm('n') +
    '</g>' +
    (action && ball
      ? `<g data-p="ball" transform="translate(${ball.at[0].toFixed(1)} ${ball.at[1].toFixed(1)}) rotate(${ball.turn})" opacity="${ball.show}">${BALLS[action.ball]}</g>`
      : '')
  )
}
/** Lies under everything, on the ground. */
export const shadowMarkup = (move: Move, sport: string | null, moment?: Moment) =>
  `<circle data-p="shadow" class="p-shadow" r="1" transform="${frameOf(stillPose(move, sport, moment)).at.shadow}"/>`
