/**
 * Takes the four screens that the landing's features show (ADR 0081), in both languages, from a running build
 * with the e2e seed: the same app, with players and clubs that the seed made up. Run it again when one of these
 * pages changes its look, with a new version in the name here and in components/landing/story-art.ts. The seed
 * counts its next game from now: about ten in the morning gives the evening a game.
 *
 *   BASE_URL=http://localhost:3100 pnpm exec tsx e2e/landing-screens.ts
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import sharp from 'sharp'

const BASE = process.env.BASE_URL ?? 'http://localhost:3100'
const OUT = process.env.OUT ?? join(import.meta.dirname, '../public/landing')
const VERSION = 'v1'
const SCREENS = [
  { name: 'find', as: 'e2e_player', path: '/games' },
  { name: 'create', as: 'e2e_player', path: '/games/new' },
  { name: 'calendar', as: 'e2e_player', path: '/games/mine' },
  { name: 'team', as: 'e2e_admin', path: '/team' },
]

async function main() {
  mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  for (const locale of ['vi', 'en'])
    for (const { name, as, path } of SCREENS) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 800 },
        deviceScaleFactor: 1.5,
        hasTouch: true,
        isMobile: true,
        reducedMotion: 'reduce',
        colorScheme: 'light',
        locale: locale === 'vi' ? 'vi-VN' : 'en-GB',
        timezoneId: 'Asia/Ho_Chi_Minh',
      })
      // The question about the location was answered before.
      await context.addInitScript(() => localStorage.setItem('scm-location-asked', '1'))
      const page = await context.newPage()
      const next = encodeURIComponent(`/${locale}${path}`)
      await page.goto(`${BASE}/api/test-auth?as=${as}&next=${next}`)
      await page.waitForLoadState('networkidle')
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      // The map draws its last tiles after the network is quiet.
      await page.waitForTimeout(name === 'find' ? 4000 : 800)
      const file = join(OUT, `screen-${name}-${locale}.${VERSION}.webp`)
      const { size } = await sharp(await page.screenshot())
        .webp({ quality: 78, effort: 6 })
        .toFile(file)
      console.log(`${file} ${Math.round(size / 1024)} KB`)
      await context.close()
    }
  await browser.close()
}

void main()
