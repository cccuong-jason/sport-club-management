import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { SocialPlatform } from '@scm/contract'
import type { BrowserDriver, BrowserSession } from './types'

/*
 * Playwright Chromium as the BrowserDriver (ADR 0033). One persistent profile per platform
 * under `profileDir/<platform>` (mode 0700), logged in once by the owner with the login CLI.
 * Stock browser: no stealth plugins, no user-agent or fingerprint changes, no proxy. The
 * library is loaded on first use, so nothing depends on it unless the social tick runs.
 */

export type PlaywrightDriverOptions = {
  profileDir: string
  /** Default true; the login CLI opens a visible window. */
  headless?: boolean
  /** Chromium executable; default Playwright's own build. */
  executablePath?: string
}

/** `profileDir/<platform>`, created owner-only. */
export function profilePath(profileDir: string, platform: SocialPlatform): string {
  const dir = join(profileDir, platform)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

const SCROLL = `(() => {
  const before = window.scrollY
  window.scrollBy(0, Math.round(window.innerHeight * 0.9))
  return window.scrollY > before
})()`

export function playwrightDriver(opts: PlaywrightDriverOptions): BrowserDriver {
  return {
    async open(platform): Promise<BrowserSession> {
      const { chromium } = await import('playwright-core')
      const context = await chromium.launchPersistentContext(
        profilePath(opts.profileDir, platform),
        {
          headless: opts.headless ?? true,
          executablePath: opts.executablePath,
          viewport: { width: 1280, height: 900 },
        },
      )
      const page = context.pages()[0] ?? (await context.newPage())
      return {
        async goto(url, { timeoutMs }) {
          const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
          return { status: res ? res.status() : null, url: page.url() }
        },
        async scroll() {
          return Boolean(await page.evaluate(SCROLL))
        },
        content: () => page.content(),
        close: () => context.close(),
      }
    },
  }
}
