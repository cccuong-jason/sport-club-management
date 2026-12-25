/**
 * Builds the art pack's gallery, its sheets and its numbers. `tsx scripts/art/gallery.ts <out dir>`
 * expects the pages' photographs (pages.ts) in <out dir>/shots.
 */
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { STRIPS, sheet } from './sheets'

const out = process.argv[2] ?? 'art-out'
const shots = `${out}/shots`
mkdirSync(shots, { recursive: true })
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const read = (p: string) => readFileSync(at(p), 'utf8')
const require = createRequire(createRequire(import.meta.url).resolve('tsx/package.json'))
const { buildSync } = require('esbuild') as {
  buildSync: (o: object) => { outputFiles: { text: string }[] }
}
const bundle = (entry: string) =>
  buildSync({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    globalName: 'art',
    target: 'es2022',
  }).outputFiles[0]!.text

const styles = ['tokens', 'art', 'textures']
  .map((f) => read(`../../src/styles/${f}.css`).replace(/@tailwind[^;]+;/g, ''))
  .join('\n')
const font = (family: string, weight: string, file: string) =>
  `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(at(`../../src/styles/fonts/${file}`)).toString('base64')}) format('woff2')}`
const css = [
  font('Nunito', '800 900', 'nunito-800-900.v1.woff2'),
  font('Be Vietnam Pro', '400', 'be-vietnam-pro-400.v1.woff2'),
  font('Be Vietnam Pro', '600', 'be-vietnam-pro-600.v1.woff2'),
  styles,
  read('./gallery.css'),
].join('\n')

const image = (file: string, width: number) =>
  `data:image/webp;base64,${execFileSync('convert', [`${shots}/${file}.png`, '-resize', `${width}x>`, '-quality', '78', 'webp:-'], { maxBuffer: 1 << 26 }).toString('base64')}`
const PAGES = [
  ['landing', 'Landing'],
  ['games-empty', 'Games, nothing in this area'],
  ['game', 'A game with free places'],
  ['home', 'Home, no match yet'],
] as const
const pages = () =>
  PAGES.map(([id, title]) => {
    if (!existsSync(`${shots}/${id}-390-light-after.png`)) return ''
    const pair = (size: '390' | '1440', c: string, width: number) =>
      `<div class="pair ${c}">${(['before', 'after'] as const)
        .map(
          (when) =>
            `<figure>${(['light', 'dark'] as const).map((t) => `<img class="on-${t}" loading="lazy" alt="${title}, ${when}, ${size} wide, ${t}" src="${image(`${id}-${size}-${t}-${when}`, width)}">`).join('')}<figcaption><b>${when === 'before' ? 'Before' : 'After'}</b></figcaption></figure>`,
        )
        .join('')}</div>`
    return `<h3>${title}</h3>${pair('1440', 'wide', 960)}${pair('390', 'phone', 390)}`
  }).join('')

const section = (id: string, title: string, text: string, body: string) =>
  `<section id="${id}"><h2>${title}</h2><p>${text}</p>${body}</section>`
const SECTIONS = [
  [
    'cast',
    'The cast',
    'Fifteen people, known by the outline: build, age, hair, kit cut. All drawn by one rig.',
  ],
  [
    'acts',
    'What they do',
    'Each act is a still that reads alone, and a short go around it. Point at one to see it again.',
  ],
  [
    'scenes',
    'Scenes',
    'One per moment of the app. The empty “?” kit is in none of them: it means a free place and nothing else.',
  ],
  ['things', 'Things', 'Can stand alone where a person would be too much.'],
  [
    'icons',
    'Icons',
    'In each row: today’s icon, the new one, its chosen state; then the same three at 16 px.',
  ],
  ['textures', 'Textures', 'Patterns that tile. The lines of small text are there to be read.'],
  [
    'rule',
    'Who stands where',
    'The game’s own id picks the people: the same on server and client, never twice on a screen, never from a user’s data.',
  ],
] as const

const client = bundle(at('./gallery-client.ts'))
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Art pack</title><style>${css}</style></head><body>
<header class="top"><h1>Art pack</h1><p>A cast, a world, icons and textures in the style of the invisible player. Phase 1: to choose from. No page of the app has changed.</p>
<nav aria-label="Sections">${SECTIONS.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}<a href="#pages">Before and after</a><button id="motion" type="button">Stop the motion</button><button id="theme" type="button">Light or dark</button></nav></header>
<main>${SECTIONS.map(([id, t, text]) => section(id, t, text, sheet(id))).join('')}${section('pages', 'Before and after', 'Photographs of the real pages with test data; the drawings were put into the open page. Follows the light or dark switch.', pages())}</main>
<script>${client}</script></body></html>`
writeFileSync(`${out}/index.html`, html)

// ---- what each part weighs
const kb = (s: string) => (gzipSync(s, { level: 9 }).length / 1024).toFixed(1)
const src = (f: string) => at(`../../src/components/art/${f}.ts`)
const weights: Record<string, string> = {
  'rig: body + pose': kb(bundle(src('body'))),
  'cast (data)': kb(bundle(src('people'))),
  things: kb(bundle(src('things'))),
  'acts, with rig, cast and things': kb(bundle(src('acts'))),
  'scenes, with everything drawn': kb(bundle(src('scenes'))),
  'player (play.ts)': kb(bundle(src('play'))),
  'icons, all': kb(bundle(src('icons'))),
  'pick, with the cast': kb(bundle(src('pick'))),
  'art.css': kb(read('../../src/styles/art.css')),
  'textures.css': kb(read('../../src/styles/textures.css')),
}
for (const s of ['cast', 'scenes', 'icons', 'textures'] as const)
  weights[`markup of the ${s} sheet`] = kb(sheet(s))
const { PICTURES } = await import('./moving')
const { svg } = await import('../../src/components/art/draw')
for (const k of ['act:laces', 'act:cheer', 'scene:noGames', 'scene:full', 'scene:rain'])
  weights[`one still, ${k}`] = kb(svg(PICTURES[k]!()))
writeFileSync(`${out}/weights.json`, JSON.stringify(weights, null, 2))
console.log(weights, `index.html ${(html.length / 1e6).toFixed(1)} MB`)

// ---- the sheets as pictures, two themes at a time
const browser = await chromium.launch()
await Promise.all(
  (['light', 'dark'] as const).map(async (theme) => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    await page.goto(`file://${out}/index.html`)
    if (theme === 'dark') await page.click('#theme')
    for (const [id] of SECTIONS)
      await page.locator(`#${id}`).screenshot({ path: `${shots}/sheet-${id}-${theme}.png` })
    if (theme === 'light')
      for (let i = 0; i < STRIPS.length; i += 6) {
        await page.setViewportSize({ width: 2300, height: 900 })
        await page.locator('main').evaluate(
          (m, h) => (m.innerHTML = `<section>${h}</section>`),
          STRIPS.slice(i, i + 6)
            .map(sheet)
            .join(''),
        )
        await page.locator('main').screenshot({ path: `${shots}/motion-${i / 6 + 1}.png` })
      }
  }),
)
await browser.close()
