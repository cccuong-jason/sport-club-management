import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { DEFAULT_PACING } from '@scm/crawler'
import { loadEnv } from '../src/env'
import { socialPacing, socialProfileDir } from '../src/social'
import {
  LoginArgsError,
  loginProfile,
  parseLoginArgs,
  runLogin,
  type LoginContext,
} from '../src/social-login'

const launches: { dir: string; options: Record<string, unknown> }[] = []
let launchCookies: { name: string; domain: string }[] = []
vi.mock('playwright-core', () => ({
  chromium: {
    launchPersistentContext: async (dir: string, options: Record<string, unknown>) => {
      launches.push({ dir, options })
      return {
        pages: () => [],
        newPage: async () => ({ goto: async () => null }),
        cookies: async () => launchCookies,
        close: async () => {},
      }
    },
  },
}))

/* The owner's login CLI (ADR 0033) against a fake browser context; nothing secret is printed. */

const COOKIE_VALUE = 'cookie-value-not-real-123'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'social-login-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function fakeContext(cookies: { name: string; domain: string; value: string }[], tabs = 0) {
  const visited: string[] = []
  const page = { goto: async (url: string) => void visited.push(url) }
  let closed = 0
  const ctx: LoginContext = {
    pages: () => (tabs > 0 ? [page] : []),
    newPage: async () => page,
    cookies: async () => cookies,
    close: async () => void closed++,
  }
  return { ctx, visited, closed: () => closed }
}

describe('login args', () => {
  test('defaults to Facebook and the configured profile directory', () => {
    expect(parseLoginArgs([], '/p')).toEqual({ platform: 'facebook', profileDir: '/p' })
    expect(parseLoginArgs(['--platform', 'tiktok', '--profile', 'rel/dir'], '/p')).toEqual({
      platform: 'tiktok',
      profileDir: resolve('rel/dir'),
    })
  })

  test('refuses an unknown platform or a flag without a value', () => {
    const code = (argv: string[]) => {
      try {
        parseLoginArgs(argv, '/p')
        return null
      } catch (e) {
        expect(e).toBeInstanceOf(LoginArgsError)
        return (e as LoginArgsError).code
      }
    }
    expect(code(['--platform', 'instagram'])).toBe('social_login_bad_platform')
    expect(code(['--platform'])).toBe('social_login_bad_args')
    expect(code(['--profile', '--platform', 'facebook'])).toBe('social_login_bad_args')
  })

  test('profile directory: configured, else under the repository', () => {
    expect(socialProfileDir('/srv/profile')).toBe('/srv/profile')
    expect(socialProfileDir(undefined)).toMatch(/\.data\/social-profile$/)
    expect(socialProfileDir('')).toMatch(/\.data\/social-profile$/)
  })
})

describe('login', () => {
  test('opens the login page in an owner-only profile and reports the session, never its value', async () => {
    const f = fakeContext([{ name: 'c_user', domain: '.facebook.com', value: COOKIE_VALUE }])
    const lines: string[] = []
    let launchedAt = ''
    let waited = 0
    const r = await loginProfile(
      { platform: 'facebook', profileDir: root },
      {
        launch: async (dir) => {
          launchedAt = dir
          return f.ctx
        },
        waitForEnter: async () => void waited++,
        say: (l) => lines.push(l),
      },
    )
    expect(r).toEqual({ present: true })
    expect(launchedAt).toBe(join(root, 'facebook'))
    expect(statSync(launchedAt).mode & 0o777).toBe(0o700)
    expect(f.visited).toEqual(['https://www.facebook.com/login'])
    expect(waited).toBe(1)
    expect(f.closed()).toBe(1)
    expect(lines.at(-1)).toContain('Session present')
    expect(lines.join('\n')).not.toContain(COOKIE_VALUE)
  })

  test('no session cookie (or one of another site): reported as missing; the context is closed', async () => {
    for (const cookies of [
      [],
      [{ name: 'c_user', domain: 'evil.example', value: COOKIE_VALUE }],
      [{ name: 'datr', domain: '.facebook.com', value: COOKIE_VALUE }],
    ]) {
      const f = fakeContext(cookies, 1)
      const lines: string[] = []
      const r = await loginProfile(
        { platform: 'facebook', profileDir: root },
        { launch: async () => f.ctx, waitForEnter: async () => {}, say: (l) => lines.push(l) },
      )
      expect(r).toEqual({ present: false })
      expect(lines.at(-1)).toContain('No session found')
      expect(f.closed()).toBe(1)
    }
  })

  test('TikTok uses its own profile and session cookie; a failure still closes the browser', async () => {
    const f = fakeContext([{ name: 'sessionid', domain: 'www.tiktok.com', value: COOKIE_VALUE }])
    const r = await loginProfile(
      { platform: 'tiktok', profileDir: root },
      { launch: async () => f.ctx, waitForEnter: async () => {}, say: () => {} },
    )
    expect(r).toEqual({ present: true })
    expect(f.visited).toEqual(['https://www.tiktok.com/login'])

    const g = fakeContext([])
    await expect(
      loginProfile(
        { platform: 'tiktok', profileDir: root },
        {
          launch: async () => g.ctx,
          waitForEnter: async () => {
            throw new Error('stdin closed')
          },
          say: () => {},
        },
      ),
    ).rejects.toThrow('stdin closed')
    expect(g.closed()).toBe(1)
  })
})

describe('runLogin', () => {
  test('a visible Chromium on the configured profile; Chromium path from env', async () => {
    launches.length = 0
    launchCookies = [{ name: 'c_user', domain: '.facebook.com' }]
    const r = await runLogin(
      [],
      { SOCIAL_BROWSER_PROFILE_DIR: root, SOCIAL_CHROMIUM_PATH: '/opt/chromium' },
      { waitForEnter: async () => {}, say: () => {} },
    )
    expect(r).toEqual({ present: true })
    expect(launches).toEqual([
      {
        dir: join(root, 'facebook'),
        options: {
          headless: false,
          executablePath: '/opt/chromium',
          viewport: { width: 1280, height: 900 },
        },
      },
    ])
  })

  test('--profile and --platform override env; an empty Chromium path means the bundled one', async () => {
    launches.length = 0
    launchCookies = []
    const other = join(root, 'other')
    const r = await runLogin(
      ['--platform', 'tiktok', '--profile', other],
      { SOCIAL_CHROMIUM_PATH: '' },
      { waitForEnter: async () => {}, say: () => {} },
    )
    expect(r).toEqual({ present: false })
    expect(launches[0]).toMatchObject({
      dir: join(other, 'tiktok'),
      options: { executablePath: undefined },
    })
    await expect(
      runLogin(['--platform', 'x'], {}, { waitForEnter: async () => {}, say: () => {} }),
    ).rejects.toThrow('social_login_bad_platform')
  })
})

describe('social pacing from env', () => {
  test('defaults, with the tick and daily budgets from env', () => {
    const p = socialPacing(
      loadEnv({
        DATABASE_URL: 'pglite://memory',
        SOCIAL_MAX_NAVIGATIONS_PER_TICK: '2',
        SOCIAL_FACEBOOK_DAILY_NAVIGATIONS: '10',
        SOCIAL_TIKTOK_DAILY_NAVIGATIONS: '5',
      }),
    )
    expect(p.facebook).toEqual({
      ...DEFAULT_PACING.facebook,
      navigationsPerTick: 2,
      dailyNavigations: 10,
    })
    expect(p.tiktok).toEqual({
      ...DEFAULT_PACING.tiktok,
      navigationsPerTick: 2,
      dailyNavigations: 5,
    })
  })
})
