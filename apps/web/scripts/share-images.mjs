#!/usr/bin/env node
// Draws the picture of a shared link in each language (ADR 0063): two players, and the kit nobody
// wears yet between them. The words are messages (`Meta.share`), so a browser sets them in the
// app's own fonts. Run it after they, the player or the logo change, and commit the files:
//   pnpm --filter @scm/web share-images
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { figureMarkup, shadowMarkup } from '../src/components/brand/figure-markup.ts'
import { kitOf, lookOf, VIEWER_LOOK } from '../src/components/brand/look.ts'
import {
  ASK,
  ASK_DOT,
  HOOK,
  HOOK_X,
  JERSEY,
  ROOF,
  WORDMARK,
  WORDMARK_WIDTH,
} from '../src/components/brand/marks.ts'

const root = new URL('..', import.meta.url).pathname
// sharp comes with Next (its image optimizer); it is not a dependency of our own.
const sharp = createRequire(createRequire(import.meta.url).resolve('next'))('sharp')
const read = (path) => readFileSync(join(root, path), 'utf8')
const css = ['fonts', 'tokens', 'player']
  .map((f) => read(`src/styles/${f}.css`))
  .join('\n')
  .replaceAll("url('./", `url('file://${root}src/styles/`)

const player = (move, worn, look, style) => `<span class="player" style="${style}"><svg
  viewBox="-95 -232 190 240" data-player="${move}" data-sport="football" data-kit="${kitOf('football')}"
  data-skin="${look.skin}" data-wear="${worn ? 1 : 0}">${shadowMarkup(move, 'football')}${figureMarkup(
    {
      move,
      sport: 'football',
      tail: look.tail,
      number: look.number,
    },
  )}</svg></span>`

const logo = `<svg class="logo" viewBox="-24 -54 ${WORDMARK_WIDTH + 172} 136">
<g transform="translate(-14 -30) scale(1.14) translate(12 0) skewX(-13)"><path class="logo-shirt" d="${JERSEY}"/><path class="logo-ask" d="${ASK}"/><path d="${ASK_DOT}"/></g>
<g transform="skewX(-15) scale(1 1.12) translate(134 -7)"><g class="logo-letters">${WORDMARK.map(
  (l) =>
    `<g transform="translate(${l.x})"><path d="${l.d}"/>${l.roof ? `<path class="logo-roof" d="${ROOF}"/>` : ''}</g>`,
).join('')}</g><path class="logo-hook" transform="translate(${HOOK_X})" d="${HOOK}"/></g></svg>`

const page = ({ title, line }) => `<!doctype html><meta charset="utf-8"><style>${css}
* { margin: 0 }
body { position: relative; width: 1200px; height: 630px; overflow: hidden; color: hsl(var(--on-art)); background: hsl(var(--scrim-football)) }
i { position: absolute; inset: 0 }
.light { background: hsl(var(--on-art) / .05); clip-path: polygon(62% 0, 86% 0, 66% 100%, 36% 100%) }
.floor { top: 70%; background: hsl(var(--deep-football)) }
.cut { background: hsl(var(--brand-tomato)); clip-path: polygon(0 100%, 100% 91%, 100% 100%) }
.player, .logo, .words { position: absolute }
.logo { left: 58px; top: 58px; height: 74px }
.words { left: 64px; top: 190px }
h1 { width: 6.4em; font: 900 86px/1.04 var(--font-num); letter-spacing: -.03em; text-wrap: balance }
p { margin: 28px 0 0 2px; font: 600 34px var(--font-body) }
</style><i class="light"></i><i class="floor"></i>
${player('stand', true, lookOf(1), 'right:365px;bottom:90px;height:290px;filter:brightness(.86)')}
${player('stand', true, lookOf(2), 'right:-40px;bottom:90px;height:290px;filter:brightness(.86)')}
${player('play', false, VIEWER_LOOK, 'right:60px;bottom:58px;height:440px')}
<i class="cut"></i>${logo}<div class="words"><h1>${title}</h1><p>${line}</p></div>`

const browser = await chromium.launch()
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } })
const draft = join(root, 'node_modules/.share.html')
for (const locale of ['vi', 'en']) {
  const { share } = JSON.parse(read(`src/messages/${locale}.json`)).Meta
  writeFileSync(draft, page(share))
  await tab.goto(`file://${draft}`)
  await tab.evaluate(() => globalThis.document.fonts.ready)
  await sharp(await tab.screenshot())
    .png({ compressionLevel: 9, palette: true })
    .toFile(join(root, `public/icons/share-${locale}.png`))
}
rmSync(draft)
await browser.close()
