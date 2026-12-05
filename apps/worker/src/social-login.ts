import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { SocialPlatform } from '@scm/contract'
import { profilePath } from '@scm/crawler'
import { socialProfileDir } from './social'

/*
 * `pnpm --filter @scm/worker fb:login [--platform facebook|tiktok] [--profile <dir>]`
 * (ADR 0033): opens a visible Chromium on the platform's login page with the persistent
 * profile the social tick uses. The owner logs the dedicated account in by hand (2FA too) and
 * presses Enter. The command then reports only whether a session cookie is present: never a
 * cookie, a name or an e-mail. The profile directory (mode 0700) is the secret; copy it to
 * the worker host, never commit it.
 */

const LOGIN_URL: Record<SocialPlatform, string> = {
  facebook: 'https://www.facebook.com/login',
  tiktok: 'https://www.tiktok.com/login',
}

/** The cookie whose presence means "logged in" (its value is never read out). */
export const SESSION_COOKIE: Record<SocialPlatform, string> = {
  facebook: 'c_user',
  tiktok: 'sessionid',
}

export type LoginArgs = { platform: SocialPlatform; profileDir: string }

export class LoginArgsError extends Error {
  constructor(readonly code: 'social_login_bad_platform' | 'social_login_bad_args') {
    super(code)
    this.name = 'LoginArgsError'
  }
}

/** `--platform` (default facebook) and `--profile` (default the configured directory). */
export function parseLoginArgs(argv: string[], configuredDir: string): LoginArgs {
  const value = (flag: string) => {
    const i = argv.indexOf(flag)
    if (i < 0) return undefined
    const v = argv[i + 1]
    if (!v || v.startsWith('--')) throw new LoginArgsError('social_login_bad_args')
    return v
  }
  const p = SocialPlatform.safeParse(value('--platform') ?? 'facebook')
  if (!p.success) throw new LoginArgsError('social_login_bad_platform')
  return { platform: p.data, profileDir: resolve(value('--profile') ?? configuredDir) }
}

/** The slice of a Playwright persistent context the login uses (tests pass a fake). */
export type LoginContext = {
  pages(): { goto(url: string): Promise<unknown> }[]
  newPage(): Promise<{ goto(url: string): Promise<unknown> }>
  cookies(): Promise<{ name: string; domain: string }[]>
  close(): Promise<void>
}

export type LoginDeps = {
  launch: (dir: string) => Promise<LoginContext>
  waitForEnter: () => Promise<void>
  say: (line: string) => void
}

export async function loginProfile(args: LoginArgs, deps: LoginDeps) {
  const dir = profilePath(args.profileDir, args.platform)
  const context = await deps.launch(dir)
  try {
    const page = context.pages()[0] ?? (await context.newPage())
    await page.goto(LOGIN_URL[args.platform])
    deps.say(`A browser window is open with the profile in ${dir}.`)
    deps.say('Log the dedicated account in by hand (including 2FA), then press Enter here.')
    await deps.waitForEnter()
    const host = args.platform === 'facebook' ? 'facebook.com' : 'tiktok.com'
    const cookies = await context.cookies()
    const present = cookies.some(
      (c) => c.name === SESSION_COOKIE[args.platform] && c.domain.replace(/^\./, '').endsWith(host),
    )
    deps.say(
      present
        ? `Session present. Copy ${dir} to the worker host (mode 0700) and set SOCIAL_BROWSER_PROFILE_DIR.`
        : 'No session found. Run the command again and finish the login before pressing Enter.',
    )
    return { present }
  } finally {
    await context.close()
  }
}

/**
 * The CLI without its terminal: arguments and env in, the login run with Playwright's
 * Chromium (visible window, the same viewport as the tick). Needs no database.
 */
export async function runLogin(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: Pick<LoginDeps, 'waitForEnter' | 'say'>,
) {
  const args = parseLoginArgs(argv, socialProfileDir(env.SOCIAL_BROWSER_PROFILE_DIR))
  const executablePath = env.SOCIAL_CHROMIUM_PATH || undefined
  const { chromium } = await import('playwright-core')
  return loginProfile(args, {
    launch: (dir) =>
      chromium.launchPersistentContext(dir, {
        headless: false,
        executablePath,
        viewport: { width: 1280, height: 900 },
      }),
    ...io,
  })
}

async function main() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const { present } = await runLogin(process.argv.slice(2), process.env, {
      waitForEnter: async () => {
        await rl.question('')
      },
      say: (l) => process.stdout.write(`${l}\n`),
    })
    process.exitCode = present ? 0 : 1
  } finally {
    rl.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    const code = (e as { code?: string })?.code
    process.stderr.write(`login failed: ${code ?? (e instanceof Error ? e.name : 'unknown')}\n`)
    process.exit(1)
  })
}
