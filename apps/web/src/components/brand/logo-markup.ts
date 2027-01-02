/*
 * The logo (ADR 0094): the empty jersey and the brand's name, all of it upright, with the same paths
 * as in the mobile app. The one drawing of it on the web: components/brand/Logo.tsx and the picture of
 * a shared link (scripts/share-images.mjs) read it from here, the app's icons (scripts/brand-icons.mjs) the jersey, and styles/player.css has its colours and
 * strokes. Letters are `currentColor`, so it works on a page, a court and a band. They are fixed art: a
 * change of name (ADR 0012) needs new ones.
 */
export const SHIRT = 'M35 14L14 19L-4 46L18 60L27 49L31 90H69L73 49L82 60L104 46L86 19L65 14L50 28Z'
export const ASK = 'M37 48V46A13.5 13.5 0 0 1 64 46C64 56 50.5 55 50.5 67'
export const ASK_DOT =
  'M47.5 72H53.5A3 3 0 0 1 56.5 75V80A3 3 0 0 1 53.5 83H47.5A3 3 0 0 1 44.5 80V75A3 3 0 0 1 47.5 72Z'

const A = 'M9 70V27A18 18 0 0 1 45 27V70M9 47H45'
const N = 'M-.5 70V0H18L36 35V0H54.5V70H36L18 35V70Z'
const ROOF = 'M10 -10L27 -23L44 -10'
/** On the last A: a question mark again. Who plays? */
const HOOK = 'M50 -31A9 9 0 0 1 68 -31C68 -24 59 -24 59 -15'
const LAST_A = 393

/** Each letter's place and its path; an N is filled, the others are strokes. */
const LETTERS: [x: number, d: string, filled?: 'filled'][] = [
  [0, 'M45 9H22A13 13 0 0 0 22 35H32A13 13 0 0 1 32 61H8'],
  [62, A],
  [124, N, 'filled'],
  [207, 'M46 9H27A18 18 0 0 0 9 27V43A18 18 0 0 0 27 61H46'],
  [269, 'M9 0V70M45 0V70M9 35H45'],
  [331, 'M9 0V43A18 18 0 0 0 45 43V0'],
  [LAST_A, A],
  [455, N, 'filled'],
]

const at = (x: number, d: string, kind?: string) =>
  `<path transform="translate(${x})" d="${d}"${kind ? ` class="logo-${kind}"` : ''}/>`

export const LOGO_WIDTH = 656
export const LOGO_HEIGHT = 139
export const LOGO_VIEW = `-14 -57 ${LOGO_WIDTH} ${LOGO_HEIGHT}`

const NAME = LETTERS.map(
  ([x, d, filled]) => at(x, d, filled) + (d === A ? at(x, ROOF, 'roof') : ''),
).join('')

/* One template and not several added up: the build's minifier loses what stands between two of them. */
/** What stands inside the `svg.logo`. */
export const LOGO_MARKUP = `<g transform="translate(-4 -24) scale(1.1)"><path class="logo-shirt" d="${SHIRT}"/><path class="logo-ask" d="${ASK}"/><path class="logo-dot" d="${ASK_DOT}"/></g><g class="logo-letters" transform="translate(130 -6) scale(1 1.1)">${NAME}${at(LAST_A, HOOK, 'hook')}</g>`
