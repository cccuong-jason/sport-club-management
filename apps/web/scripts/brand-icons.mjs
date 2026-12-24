#!/usr/bin/env node
// Draws the app's icons and the picture of a shared link from the logo and the player themselves
// (ADR 0061), in the colours of tokens.css. Run it after either changes, and commit the files:
//   pnpm --filter @scm/web brand-icons
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { figureMarkup } from '../src/components/brand/figure-markup.ts'
import {
  ASK,
  ASK_DOT,
  HOOK,
  HOOK_X,
  JERSEY,
  ROOF,
  WORDMARK,
} from '../src/components/brand/marks.ts'

const root = new URL('..', import.meta.url).pathname
// sharp comes with Next (its image optimizer); it is not a dependency of our own.
const sharp = createRequire(createRequire(import.meta.url).resolve('next'))('sharp')

const css = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8')
const token = (name) => {
  const [, h, s, l] = new RegExp(`--${name}: ([\\d.]+) ([\\d.]+%) ([\\d.]+%);`).exec(css)
  return `hsl(${h}, ${s}, ${l})`
}
const [tomato, cream, ink] = ['brand-tomato', 'brand-cream', 'brand-ink'].map(token)
const pitch = token('brand-pitch')
const at = (d, extra) => `<path d="${d}" ${extra}/>`
/** The jersey with its question mark, as in the logo. */
const jersey = (fill, ask) =>
  at(JERSEY, `fill="${fill}"`) +
  at(ASK, `fill="none" stroke="${ask}" stroke-width="11.5"`) +
  at(ASK_DOT, `fill="${ask}"`)

/** The tomato jersey on its dark tile. */
function icon({ radius, scale }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" rx="${radius}" fill="${ink}"/>
<g transform="translate(60 60) scale(${scale}) skewX(-13) translate(-50 -52)">${jersey(tomato, cream)}</g>
</svg>
`
}

const [mark, sock, boot, shorts, kit, dark, light, inside] = [
  'brand-cream',
  'brand-cream',
  'brand-sun',
  'shorts-ink',
  'kit-tomato',
  'kit-tomato-dark',
  'kit-tomato-light',
  'kit-tomato-inside',
].map(token)
/** The colours of styles/player.css, for the one kit drawn here. */
const FIGURE_CSS = `
.body, .p-number, .p-trail { display: none }
.p-shirt { fill: ${kit}; stroke: ${kit}; stroke-width: 3 } .p-shirt.f { fill: ${dark}; stroke: ${dark} }
.p-trim { fill: ${kit} } .p-trim.f { fill: ${dark} } .p-fold { fill: ${dark} } .p-light { fill: ${light} }
.p-inside { fill: ${inside} } .p-shorts, .p-sole, .b-ink { fill: ${shorts} }
.p-sock { fill: ${sock} } .p-boot { fill: ${boot} } .p-mark, .p-wrist { fill: ${mark} }
.p-collar { fill: none; stroke: ${mark}; stroke-width: 4.5 } .p-ask { fill: none; stroke: ${mark}; stroke-width: 9.5 } .p-ask path + path { fill: ${mark}; stroke: none }
.b-white { fill: ${mark} } .b-line { fill: none; stroke: ${shorts}; stroke-width: 1.8 }`
const figure = figureMarkup({ move: 'play', sport: 'football', number: 7 })

/** The picture a shared link shows: the logo on a court, and the kit nobody wears yet. */
function share() {
  const letters = WORDMARK.map(
    (l) =>
      `<g transform="translate(${l.x})">${at(l.d, 'stroke-width="20"')}${l.roof ? at(ROOF, 'stroke-width="12"') : ''}</g>`,
  ).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><style>${FIGURE_CSS}</style>
<rect width="1200" height="630" fill="${token('scrim-football')}"/>
<path d="M760 0H1060L700 630H180Z" fill="${cream}" opacity=".05"/>
<path d="M0 450H1200V630H0Z" fill="${pitch}"/>
<path d="M0 450H1200M690 630L800 450M1180 630L1070 450" stroke="${cream}" stroke-width="5" opacity=".45"/>
<g transform="translate(990 552) scale(2.1)">${figure}</g>
<path d="M0 630L1200 560V630Z" fill="${tomato}"/>
<g transform="translate(70 235) scale(1.02)">
<g transform="translate(-14 -30) scale(1.14) translate(12 0) skewX(-13)">${jersey(tomato, cream)}</g>
<g transform="skewX(-15) scale(1 1.12) translate(134 -7)" fill="none" stroke="${cream}">${letters}<g transform="translate(${HOOK_X})">${at(HOOK, `stroke="${tomato}" stroke-width="10.5"`)}</g></g>
</g>
</svg>`
}

const png = (svg, size) =>
  sharp(Buffer.from(svg), { density: 600 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer()

/** An .ico is a small directory of PNGs. */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let at = head.length
  images.forEach(({ size, data }, i) => {
    const o = 6 + 16 * i
    head[o] = size
    head[o + 1] = size
    head.writeUInt16LE(1, o + 4)
    head.writeUInt16LE(32, o + 6)
    head.writeUInt32LE(data.length, o + 8)
    head.writeUInt32LE(at, o + 12)
    at += data.length
  })
  return Buffer.concat([head, ...images.map((i) => i.data)])
}

const rounded = icon({ radius: 27, scale: 0.94 })
/** Apple and maskable icons are cut by the phone. */
const full = icon({ radius: 0, scale: 0.86 })
const app = join(root, 'src/app')
const out = join(root, 'public/icons')
mkdirSync(out, { recursive: true })
writeFileSync(join(app, 'icon.svg'), rounded)
writeFileSync(
  join(app, 'favicon.ico'),
  ico(
    await Promise.all(
      [16, 32, 48].map(async (size) => ({
        size,
        data: await png(rounded, size),
      })),
    ),
  ),
)
writeFileSync(join(app, 'apple-icon.png'), await png(full, 180))
writeFileSync(join(out, 'icon-192.png'), await png(rounded, 192))
writeFileSync(join(out, 'icon-512.png'), await png(rounded, 512))
// A maskable icon is cut to a circle of 80% at worst.
const maskable = icon({ radius: 0, scale: 0.7 })
writeFileSync(join(out, 'maskable-512.png'), await png(maskable, 512))
writeFileSync(
  join(out, 'share.png'),
  await sharp(Buffer.from(share())).png({ compressionLevel: 9, palette: true }).toBuffer(),
)
