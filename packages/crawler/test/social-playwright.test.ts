import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { playwrightDriver, profilePath } from '../src'

/* The Playwright driver against a mocked playwright-core: no browser is started in unit tests. */

const launches: { dir: string; options: Record<string, unknown> }[] = []
const page = {
  goto: vi.fn(
    async (_url: string, _opts: unknown) => ({ status: () => 200 }) as { status(): number } | null,
  ),
  url: vi.fn(() => 'https://www.facebook.com/x'),
  evaluate: vi.fn(async (_script: string) => true as unknown),
  content: vi.fn(async () => '<html></html>'),
}
let existingPages: unknown[] = []
const context = {
  pages: () => existingPages,
  newPage: vi.fn(async () => page),
  close: vi.fn(async () => {}),
}

vi.mock('playwright-core', () => ({
  chromium: {
    launchPersistentContext: async (dir: string, options: Record<string, unknown>) => {
      launches.push({ dir, options })
      return context
    },
  },
}))

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'social-profile-'))
  launches.length = 0
  existingPages = []
  vi.clearAllMocks()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('playwright driver', () => {
  test('profile directory per platform, owner-only', () => {
    const dir = profilePath(root, 'facebook')
    expect(dir).toBe(join(root, 'facebook'))
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  test('opens a persistent headless context with a stock browser and maps page calls', async () => {
    const s = await playwrightDriver({ profileDir: root }).open('tiktok')
    expect(launches).toEqual([
      {
        dir: join(root, 'tiktok'),
        options: {
          headless: true,
          executablePath: undefined,
          viewport: { width: 1280, height: 900 },
        },
      },
    ])
    expect(context.newPage).toHaveBeenCalledOnce()
    expect(await s.goto('https://www.tiktok.com/@a', { timeoutMs: 1234 })).toEqual({
      status: 200,
      url: 'https://www.facebook.com/x',
    })
    expect(page.goto).toHaveBeenCalledWith('https://www.tiktok.com/@a', {
      waitUntil: 'domcontentloaded',
      timeout: 1234,
    })
    expect(await s.scroll()).toBe(true)
    page.evaluate.mockResolvedValueOnce(false)
    expect(await s.scroll()).toBe(false)
    expect(await s.content()).toBe('<html></html>')
    await s.close()
    expect(context.close).toHaveBeenCalledOnce()
  })

  test('reuses the open tab; a null response has no status; headed for the login CLI', async () => {
    existingPages = [page]
    const s = await playwrightDriver({
      profileDir: root,
      headless: false,
      executablePath: '/bin/c',
    }).open('facebook')
    expect(context.newPage).not.toHaveBeenCalled()
    expect(launches[0]!.options).toMatchObject({ headless: false, executablePath: '/bin/c' })
    page.goto.mockResolvedValueOnce(null)
    expect(await s.goto('https://www.facebook.com/a', { timeoutMs: 1 })).toEqual({
      status: null,
      url: 'https://www.facebook.com/x',
    })
  })
})
