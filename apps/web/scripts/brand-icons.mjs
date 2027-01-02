#!/usr/bin/env node
// Draws the app's icons, the logo's jersey without the name (ADR 0094), in the colours of tokens.css. Run it after
// either changes, and commit the files (a shared link's picture: share-images.mjs):
//   pnpm --filter @scm/web brand-icons
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { ASK, ASK_DOT, SHIRT } from '../src/components/brand/logo-markup.ts'

const root = new URL('..', import.meta.url).pathname
// sharp comes with Next (its image optimizer); it is not a dependency of our own.
const sharp = createRequire(createRequire(import.meta.url).resolve('next'))('sharp')

const css = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8')
const token = (name) => {
  const [, h, s, l] = new RegExp(`--${name}: ([\\d.]+) ([\\d.]+%) ([\\d.]+%);`).exec(css)
  return `hsl(${h}, ${s}, ${l})`
}
const [shirt, question, ink] = ['logo-shirt', 'logo-ask', 'brand-ink'].map(token)
const at = (d, extra) => `<path d="${d}" ${extra}/>`
/** The jersey with its question mark. */
const jersey = (fill, ask) =>
  at(SHIRT, `fill="${fill}" stroke="${fill}" stroke-width="7" stroke-linejoin="round"`) +
  at(ASK, `fill="none" stroke="${ask}" stroke-width="11.5"`) +
  at(ASK_DOT, `fill="${ask}"`)

/** The jersey on its dark tile. */
function icon({ radius, scale }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
<rect width="120" height="120" rx="${radius}" fill="${ink}"/>
<g transform="translate(60 60) scale(${scale}) translate(-50 -52)">${jersey(shirt, question)}</g>
</svg>
`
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
