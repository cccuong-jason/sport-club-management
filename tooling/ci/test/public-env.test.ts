import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTemplate } from '../src/env-docs'
import {
  DOTENV_FILES,
  isPublicName,
  PASSTHROUGH,
  publicBuildEnv,
  serverNamesIn,
} from '../src/public-env'

describe('publicBuildEnv', () => {
  const host = {
    PATH: '/usr/bin',
    HOME: '/home/ci',
    CI: 'true',
    CLERK_SECRET_KEY: 'sk_live_secret',
    DATABASE_URL: 'postgres://secret',
    NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
    NEXT_PUBLIC_NOT_IN_TEMPLATE: 'x',
    GITHUB_TOKEN: 'ghs_secret',
    UNDEFINED_ONE: undefined,
  }

  it('keeps plumbing, sets every public template name and drops everything else', () => {
    const r = publicBuildEnv(host, [
      'CLERK_SECRET_KEY',
      'NEXT_PUBLIC_POSTHOG_HOST',
      'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
      'NEXT_PUBLIC_POSTHOG_HOST',
      'DATABASE_URL',
    ])
    expect(r.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/ci',
      CI: 'true',
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
      NEXT_PUBLIC_POSTHOG_HOST: 'https://eu.i.posthog.com',
    })
    expect(r.publicNames).toEqual(['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'NEXT_PUBLIC_POSTHOG_HOST'])
    expect(serverNamesIn(r.env)).toEqual([])
  })

  it('names server variables that slipped into an environment', () => {
    expect(serverNamesIn({ PATH: '/', NEXT_PUBLIC_X: '1', DATABASE_URL: 'x', A: 'b' })).toEqual([
      'A',
      'DATABASE_URL',
    ])
  })

  it('never passes a non-public, non-plumbing name, whatever the host and template hold', () => {
    const name = fc.stringMatching(/^[A-Z][A-Z0-9_]{0,15}$/)
    fc.assert(
      fc.property(
        fc.dictionary(name, fc.string()),
        fc.array(
          fc.oneof(
            name,
            name.map((n) => `NEXT_PUBLIC_${n}`),
          ),
        ),
        (hostEnv, template) => serverNamesIn(publicBuildEnv(hostEnv, template).env).length === 0,
      ),
    )
  })

  it('treats only NEXT_PUBLIC_ names as public and passes no configuration as plumbing', () => {
    expect(isPublicName('NEXT_PUBLIC_A')).toBe(true)
    expect(isPublicName('PUBLIC_A')).toBe(false)
    for (const k of PASSTHROUGH) {
      expect(k).not.toMatch(/SECRET|TOKEN|KEY|PASSWORD|DATABASE|CLERK|SENTRY|POSTHOG|R2_/)
    }
  })

  it('checks the env files next build would load', () => {
    expect(DOTENV_FILES).toContain('.env.local')
    expect(DOTENV_FILES).toContain('apps/web/.env.production.local')
  })
})

describe('deploy/vercel.env.example', () => {
  const text = readFileSync(new URL('../../../deploy/vercel.env.example', import.meta.url), 'utf8')
  const { entries } = parseTemplate(text, 'vercel')

  it('lists the public names the build needs and the server names it must not', () => {
    const names = entries.map((e) => e.name)
    expect(names).toContain('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY')
    expect(names).toContain('CLERK_SECRET_KEY')
    expect(publicBuildEnv({}, names).publicNames.every(isPublicName)).toBe(true)
  })

  it('marks every secret-looking server variable as secret in its comment', () => {
    for (const e of entries) {
      if (/SECRET|TOKEN|PASSWORD|DATABASE_URL|ENC_KEY|ACCESS_KEY/.test(e.name)) {
        expect(e.comment, e.name).toMatch(/Secret\./)
      }
    }
  })
})
