import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/*
 * Static checks of the deploy files (ADR 0041). Docker runs only in CI, so these catch the
 * mistakes that would otherwise surface only there: unpinned bases, a root user, a missing
 * volume, a service without log rotation.
 */

const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8')
const dockerfile = read('Dockerfile')
const compose = read('deploy/compose.yml')
const smoke = read('.github/ci/compose.smoke.yml')

/** Top-level service blocks of a compose file, by name. */
function services(yaml: string): Map<string, string> {
  const body = yaml.slice(yaml.indexOf('\nservices:\n') + '\nservices:\n'.length)
  const end = body.search(/^\S/m)
  const block = end < 0 ? body : body.slice(0, end)
  const out = new Map<string, string>()
  const parts = block.split(/^ {2}(?=[a-z][\w-]*:\s*$)/m).filter((p) => p.trim())
  for (const p of parts) {
    const name = p.slice(0, p.indexOf(':'))
    out.set(name, p)
  }
  return out
}

describe('Dockerfile', () => {
  it('pins the Node base by version and digest, and builds every stage from it', () => {
    const arg = dockerfile.match(/^ARG NODE_IMAGE=(\S+)$/m)?.[1]
    expect(arg).toMatch(/^node:22\.\d+\.\d+-bookworm-slim@sha256:[0-9a-f]{64}$/)
    const froms = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((m) => m[1])
    const stages = new Set([...dockerfile.matchAll(/^FROM \S+ AS (\S+)/gm)].map((m) => m[1]))
    for (const f of froms) expect(f === '${NODE_IMAGE}' || stages.has(f), f).toBe(true)
  })

  it('pins pnpm to the version in package.json', () => {
    const pm = (JSON.parse(read('package.json')) as { packageManager: string }).packageManager
    expect(dockerfile).toContain(`pnpm@${pm.replace('pnpm@', '')}`)
  })

  it('runs api, worker and web as the unprivileged node user', () => {
    for (const target of ['api', 'worker', 'web']) {
      const stage = dockerfile
        .split(new RegExp(`^FROM \\S+ AS ${target}$`, 'm'))[1]
        .split(/^FROM /m)[0]
      expect(stage, target).toMatch(/^USER node$/m)
    }
  })

  it('installs Chromium only in the worker stage', () => {
    const stages = dockerfile.split(/^FROM /m)
    const withBrowser = stages.filter((s) => s.includes('playwright-core install'))
    expect(withBrowser).toHaveLength(1)
    expect(withBrowser[0]).toMatch(/^\S+ AS worker$/m)
    expect(withBrowser[0]).toContain('--only-shell chromium')
  })

  it('installs only production dependencies into the worker', () => {
    expect(dockerfile).toContain(
      "pnpm install --frozen-lockfile --offline --prod --filter '@scm/worker...'",
    )
  })

  it('ships an executable worker entrypoint with every documented command', () => {
    const entry = read('docker/worker-entrypoint.sh')
    for (const cmd of [
      'worker',
      'crawl',
      'coverage',
      'migrate',
      'db-check',
      'db-bootstrap',
      'browser-check',
    ]) {
      expect(entry).toMatch(new RegExp(`^ {2}${cmd}\\)`, 'm'))
    }
    const mode = statSync(new URL('../../../docker/worker-entrypoint.sh', import.meta.url)).mode
    expect(mode & 0o111).not.toBe(0)
  })
})

describe('deploy/compose.yml', () => {
  const svc = services(compose)

  it('has caddy, api, worker and the one-off migrate service', () => {
    expect([...svc.keys()]).toEqual(['caddy', 'api', 'worker', 'migrate'])
  })

  it('pins third-party images by digest and ours by the deploy tag', () => {
    for (const [name, body] of svc) {
      const image = body.match(/^\s+image: (.+)$/m)?.[1] ?? ''
      if (image.startsWith('${SCM_IMAGE_REGISTRY')) {
        expect(image, name).toMatch(/-(api|worker):\$\{SCM_IMAGE_TAG:\?/)
      } else {
        expect(image, name).toMatch(/@sha256:[0-9a-f]{64}$/)
      }
    }
  })

  it('rotates the logs of every service and hardens every container', () => {
    for (const [name, body] of svc) {
      expect(body, name).toContain('logging: *logging')
      expect(body, name).toContain('<<: *hardening')
    }
    expect(compose).toMatch(/max-size: '\d+m'/)
    expect(compose).toMatch(/max-file: '\d+'/)
  })

  it('health-checks the api and gates the worker and caddy on it', () => {
    expect(svc.get('api')).toContain("fetch('http://127.0.0.1:4000/health')")
    expect(svc.get('worker')).toContain("fetch('http://api:4000/health/jobs')")
    for (const name of ['caddy', 'worker']) {
      expect(svc.get(name)).toMatch(/api:\n\s+condition: service_healthy/)
    }
  })

  it('keeps the crawl cache on a named volume', () => {
    expect(svc.get('worker')).toContain('crawl_cache:/var/lib/scm/crawl-cache')
    expect(svc.get('worker')).toContain('CRAWL_CACHE_DIR: /var/lib/scm/crawl-cache')
    expect(compose).toMatch(/^volumes:\n(?:\s+\w+:\n)*\s+crawl_cache:/m)
  })

  it('keeps migrate out of `up` and reads secrets only from the env files', () => {
    expect(svc.get('migrate')).toMatch(/profiles:\n\s+- ops/)
    expect(compose).not.toMatch(/(TOKEN|SECRET|PASSWORD|KEY)\w*: \S/)
  })

  it('exposes only Caddy on the host', () => {
    for (const [name, body] of svc) {
      if (name !== 'caddy') expect(body, name).not.toMatch(/^\s+ports:/m)
    }
  })
})

describe('.github/ci/compose.smoke.yml', () => {
  it('overlays PostGIS 17 and the fixture upstream on the production services', () => {
    const s = services(smoke)
    expect(s.get('db')).toContain('image: postgis/postgis:17-3.5')
    expect(s.get('fixtures')).toContain('/fixtures')
    for (const name of ['api', 'worker', 'migrate']) expect(services(compose).has(name)).toBe(true)
  })
})

describe('deploy/deploy.sh', () => {
  const script = read('deploy/deploy.sh')

  it('migrates once before starting the new containers', () => {
    const migrate = script.indexOf('run --rm migrate')
    const start = script.indexOf('if start "$tag" true')
    expect(migrate).toBeGreaterThan(0)
    expect(start).toBeGreaterThan(migrate)
  })

  it('rolls back by tag with the startup check off and never migrates on rollback', () => {
    const rollback = script.slice(script.indexOf('rollback() {'), script.indexOf('status() {'))
    expect(rollback).toContain('start "$prev" false')
    expect(rollback).not.toContain('migrate')
  })
})
