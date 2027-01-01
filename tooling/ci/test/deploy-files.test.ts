import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTemplate } from '../src/env-docs'

/*
 * Static checks of the deploy files (ADR 0042). Docker runs only in CI, so these catch the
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
      'staff',
      'external-games',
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

/* ---- Self-host mode (ADR 0049) ------------------------------------------------------------ */

const overlay = read('deploy/selfhost/compose.yml')

/** "4608m" / "4g" -> MiB. */
function mib(v: string): number {
  const m = v.match(/^(\d+(?:\.\d+)?)([mg])$/)
  if (!m) throw new Error(`unexpected memory value ${v}`)
  return Number(m[1]) * (m[2] === 'g' ? 1024 : 1)
}

describe('deploy/selfhost/compose.yml', () => {
  const svc = services(overlay)
  const limited = [...svc.entries()].filter(([name]) => name !== 'caddy')

  it('adds db, web, the tunnel and backups, and switches Caddy off with a profile', () => {
    expect([...svc.keys()]).toEqual([
      'caddy',
      'db',
      'api',
      'worker',
      'migrate',
      'web',
      'cloudflared',
      'backup',
      'backup-upload',
    ])
    expect(svc.get('caddy')).toMatch(/profiles:\n\s+- vps\n/)
    for (const name of ['backup', 'backup-upload']) {
      expect(svc.get(name), name).toMatch(/profiles:\n\s+- ops\n/)
    }
  })

  it('limits every service, at most 4 CPUs and 12 GB together, the worker getting the most', () => {
    const limits = limited.map(([name, body]) => {
      const cpus = body.match(/^\s+cpus: ([\d.]+)$/m)?.[1]
      const mem = body.match(/^\s+mem_limit: (\S+)$/m)?.[1]
      expect(cpus, name).toBeDefined()
      expect(mem, name).toBeDefined()
      return { name, cpus: Number(cpus), mem: mib(mem!) }
    })
    expect(limits.reduce((a, l) => a + l.cpus, 0)).toBeLessThanOrEqual(4)
    expect(limits.reduce((a, l) => a + l.mem, 0)).toBeLessThanOrEqual(12 * 1024)
    const worker = limits.find((l) => l.name === 'worker')!
    for (const l of limits) {
      expect(worker.cpus, l.name).toBeGreaterThanOrEqual(l.cpus)
      expect(worker.mem, l.name).toBeGreaterThanOrEqual(l.mem)
    }
    // The table in the header comment says the same.
    for (const l of limits) {
      const row = overlay.match(new RegExp(`^#\\s+${l.name}\\s+([\\d.]+)\\s+(\\d+m)\\s`, 'm'))
      expect(row, l.name).not.toBeNull()
      expect(Number(row![1]), l.name).toBe(l.cpus)
      expect(mib(row![2]!), l.name).toBe(l.mem)
    }
  })

  it('pins third-party images by digest and ours by the deploy tag', () => {
    for (const [name, body] of svc) {
      const image = body.match(/^\s+image: (.+)$/m)?.[1]
      if (!image) continue
      if (image.startsWith('${SCM_IMAGE_REGISTRY')) {
        expect(image, name).toMatch(/-web:\$\{SCM_IMAGE_TAG:\?/)
      } else {
        expect(image, name).toMatch(/^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/)
      }
    }
    // pg_dump comes from the same image as the server, so their major versions match.
    const dbImage = svc.get('db')!.match(/^\s+image: (.+)$/m)![1]
    expect(dbImage).toMatch(/^postgis\/postgis:17-/)
    expect(svc.get('backup')).toContain(`image: ${dbImage}`)
  })

  it('opens no host port at all (the tunnel is the only way in), at most on 127.0.0.1', () => {
    for (const [name, body] of svc) {
      const ports = body.match(/^\s+ports:\n((?:\s+- .+\n)+)/m)?.[1] ?? ''
      for (const p of ports.split('\n').filter((l) => l.trim())) {
        expect(p, name).toMatch(/- '?127\.0\.0\.1:/)
      }
    }
    expect(overlay).not.toMatch(/^\s+ports:/m)
    expect(overlay).not.toMatch(/0\.0\.0\.0:\d+:/)
  })

  it('rotates logs and hardens every service it defines in full', () => {
    for (const [name, body] of svc) {
      if (!/^\s+image: /m.test(body)) continue
      expect(body, name).toContain('logging: *logging')
      expect(body, name).toContain('<<: *hardening')
    }
  })

  it('reads secrets only from env files', () => {
    expect(overlay).not.toMatch(/(TOKEN|SECRET|PASSWORD|KEY)\w*: \S/)
    expect(svc.get('db')).toMatch(/env_file:\n\s+- db\.env/)
    expect(svc.get('cloudflared')).toMatch(/env_file:\n\s+- tunnel\.env/)
    expect(svc.get('web')).toMatch(/env_file:\n\s+- web\.env/)
  })

  it('runs PostGIS unprivileged, on a volume, initialised once, healthy only over TCP', () => {
    const db = svc.get('db')!
    expect(db).toContain('user: postgres')
    expect(db).toContain('pg_data:/var/lib/postgresql/data')
    expect(db).toContain('./selfhost/db-init.sh:/docker-entrypoint-initdb.d/20-scm.sh:ro')
    expect(db).toContain('pg_isready -h 127.0.0.1')
    expect(db).toContain('shared_buffers=1GB')
    for (const name of ['api', 'worker', 'migrate', 'web', 'backup']) {
      expect(svc.get(name), name).toMatch(/db:\n\s+condition: service_healthy/)
    }
  })

  it('routes the tunnel without a local config and keeps uploads and dumps on volumes', () => {
    expect(svc.get('cloudflared')).toContain("command: ['tunnel', '--no-autoupdate', 'run']")
    expect(svc.get('web')).toContain('web_uploads:/app/.data/uploads')
    expect(svc.get('backup')).toContain('backups:/backups')
    expect(svc.get('backup-upload')).toContain('backups:/backups:ro')
    expect(overlay).toMatch(/^volumes:\n\s+pg_data:\n\s+web_uploads:\n\s+backups:/m)
  })
})

describe('deploy/selfhost/router.yml', () => {
  const file = read('deploy/selfhost/router.yml')
  const svc = services(file)

  it('is an overlay of its own: the stack without it keeps its limits', () => {
    expect([...svc.keys()]).toEqual(['router', 'router-build'])
    expect(overlay).not.toContain('router')
  })

  it('has limits that match its header, no host port, one pinned image, a health check', () => {
    expect(file).not.toMatch(/^\s+ports:/m)
    const images = new Set<string>()
    for (const [name, body] of svc) {
      const cpus = body.match(/^\s+cpus: ([\d.]+)$/m)![1]
      const mem = body.match(/^\s+mem_limit: (\S+)$/m)![1]
      const row = file.match(new RegExp(`^#\\s+${name}\\s+([\\d.]+)\\s+(\\d+m)\\s`, 'm'))!
      expect([Number(row[1]), row[2]], name).toEqual([Number(cpus), mem])
      images.add(body.match(/^\s+image: (.+)$/m)![1]!)
      expect(body, name).toContain('logging: *logging')
      expect(body, name).toContain('<<: *hardening')
      expect(body, name).toContain('read_only: true')
    }
    expect([...images]).toHaveLength(1)
    expect([...images][0]).toMatch(/@sha256:[0-9a-f]{64}$/)
    expect(svc.get('router')).toContain('healthcheck:')
    expect(svc.get('router')).toContain("user: '65534:65534'")
    // The build reads the worker's extract and needs no network.
    expect(svc.get('router-build')).toContain('crawl_cache:/crawl-cache:ro')
    expect(svc.get('router-build')).toContain('network_mode: none')
    expect(svc.get('router-build')).toMatch(/profiles:\n\s+- ops\n/)
  })
})

describe('deploy/selfhost files', () => {
  const manifest = read('deploy/selfhost/files.txt')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(' ') as [string, string, string])
  const exec = (p: string) =>
    (statSync(new URL(`../../../${p}`, import.meta.url)).mode & 0o111) !== 0

  it('lists every deploy file once, with the mode it has in the repository', () => {
    const shipped = new Set(manifest.map(([src]) => src))
    for (const f of [
      'deploy/compose.yml',
      'deploy/deploy.sh',
      'deploy/selfhost/compose.yml',
      'deploy/selfhost/db-init.sh',
      'deploy/selfhost/pg-backup.sh',
      'deploy/selfhost/backup-upload.sh',
      'deploy/selfhost/backup.sh',
      'deploy/selfhost/pull-deploy.sh',
      'deploy/selfhost/files.txt',
    ]) {
      expect(shipped.has(f), f).toBe(true)
    }
    expect(shipped.size).toBe(manifest.length)
    for (const [src, dest, mode] of manifest) {
      expect(['644', '755'], src).toContain(mode)
      expect(exec(src), src).toBe(mode === '755')
      expect(dest, src).toBe(src.replace(/^deploy\//, ''))
    }
    expect(exec('deploy/selfhost/install.sh')).toBe(true)
  })

  it('documents every name of the self-host env templates, with no values', () => {
    for (const f of ['db.env.example', 'tunnel.env.example', 'backup.env.example']) {
      const parsed = parseTemplate(read(`deploy/selfhost/${f}`), f)
      expect(parsed.problems, f).toEqual([])
    }
    const names = (f: string) =>
      parseTemplate(read(`deploy/selfhost/${f}`), f).entries.map((e) => e.name)
    const upload = read('deploy/selfhost/backup-upload.sh')
    const used = new Set([...upload.matchAll(/\b(BACKUP_S3_[A-Z_]+)/g)].map((m) => m[1]))
    expect(names('backup.env.example').sort()).toEqual([...used].sort())
    expect(names('db.env.example')).toEqual(['POSTGRES_PASSWORD', 'SCM_DB_APP_PASSWORD'])
    expect(read('deploy/selfhost/db-init.sh')).toContain('SCM_DB_APP_PASSWORD')
    expect(read('deploy/selfhost/pg-backup.sh')).toContain('POSTGRES_PASSWORD')
    expect(names('tunnel.env.example')).toEqual(['TUNNEL_TOKEN'])
  })

  it('keeps every secret out of the repository: no value next to a secret-looking name', () => {
    const files = [
      ...manifest.map(([src]) => src),
      'deploy/selfhost/install.sh',
      'deploy/compose.env.example',
      'deploy/api.env.example',
      'deploy/worker.env.example',
      'deploy/vercel.env.example',
      'deploy/selfhost/db.env.example',
      'deploy/selfhost/tunnel.env.example',
      'deploy/selfhost/backup.env.example',
    ]
    for (const f of files) {
      const text = read(f)
      expect(text, f).not.toMatch(/^\s*[A-Z_]*(TOKEN|SECRET|PASSWORD|_KEY)[A-Z_]*=[^\s$"]/m)
      // Long hex or base64 runs are digests (sha256:...) or nothing.
      for (const m of text.matchAll(/(?<![\w:])[0-9a-f]{40,}|[A-Za-z0-9+/]{40,}={0,2}/g)) {
        expect(text.slice(Math.max(0, m.index - 7), m.index), `${f}: ${m[0].slice(0, 8)}...`).toBe(
          'sha256:',
        )
      }
    }
  })

  it('has the db owner login match the layout the bootstrap and CI expect', () => {
    const init = read('deploy/selfhost/db-init.sh')
    expect(init).toContain('CREATE ROLE scm LOGIN PASSWORD')
    expect(init).toMatch(/CREATEROLE BYPASSRLS;/)
    expect(init).not.toMatch(/SUPERUSER/)
    expect(init).toContain('CREATE EXTENSION postgis WITH SCHEMA extensions;')
    expect(init).toContain('CREATE EXTENSION pg_trgm WITH SCHEMA extensions;')
    expect(init).toContain('GRANT USAGE ON SCHEMA extensions TO scm WITH GRANT OPTION;')
  })

  it('pull-deploy uses no token and follows only the Images workflow on main', () => {
    const s = read('deploy/selfhost/pull-deploy.sh')
    expect(s).not.toMatch(/authorization|GITHUB_TOKEN|GH_TOKEN/i)
    expect(s).toContain('WORKFLOW=images.yml')
    expect(s).toContain('BRANCH=main')
    expect(s).toContain('flock -n 8')
  })

  it('installs timers that run the deploy check every 5 minutes and the backup nightly', () => {
    const deployTimer = read('deploy/selfhost/systemd/scm-deploy.timer')
    expect(deployTimer).toContain('OnUnitActiveSec=5min')
    const backupTimer = read('deploy/selfhost/systemd/scm-backup.timer')
    expect(backupTimer).toMatch(/OnCalendar=\*-\*-\* 03:30:00 Asia\/Ho_Chi_Minh/)
    expect(backupTimer).toContain('Persistent=true')
    for (const s of ['scm-deploy.service', 'scm-backup.service']) {
      expect(read(`deploy/selfhost/systemd/${s}`)).toMatch(
        /^ExecStart=@SCM_DIR@\/selfhost\/\S+\.sh$/m,
      )
      expect(read(`deploy/selfhost/systemd/${s}`)).toContain('Type=oneshot')
    }
  })
})

describe('web image build (ADR 0049)', () => {
  const images = read('.github/workflows/images.yml')

  it('takes exactly the public NEXT_PUBLIC_* names of the Vercel template as build arguments', () => {
    const stage = dockerfile.split(/^FROM \S+ AS web-build$/m)[1]!.split(/^FROM /m)[0]!
    const args = [...stage.matchAll(/^ARG (\w+)=$/gm)].map((m) => m[1]).sort()
    const publicNames = parseTemplate(read('deploy/vercel.env.example'), 'vercel')
      .entries.map((e) => e.name)
      .filter((n) => n.startsWith('NEXT_PUBLIC_'))
      .sort()
    expect(args).toEqual(publicNames)
  })

  it('passes repository variables, never secrets, to the web build', () => {
    const step = images.slice(images.indexOf('- name: Build web image'))
    const block = step.slice(0, step.indexOf('\n      - name:', 10))
    expect(block).toContain('target: web')
    expect(block).not.toContain('secrets.')
    for (const m of block.matchAll(/^\s+(NEXT_PUBLIC_\w+)=\$\{\{ (.+?) \}\}$/gm)) {
      expect(m[2]).toBe(`vars.${m[1]}`)
    }
    expect([...block.matchAll(/NEXT_PUBLIC_\w+=/g)]).toHaveLength(7)
  })

  it('pushes the web image on main and lints every shell script', () => {
    expect(images).toMatch(/for image in api worker web; do/)
    const lint = images.match(/shellcheck (.+)/)?.[1] ?? ''
    for (const f of [
      'deploy/deploy.sh',
      'deploy/selfhost/*.sh',
      'docker/worker-entrypoint.sh',
      '.github/ci/*.sh',
    ]) {
      expect(lint, f).toContain(f)
    }
  })

  it('keeps the SSH deploy job a no-op without its secrets', () => {
    expect(images).toContain('echo "enabled=false" >> "$GITHUB_OUTPUT"')
    expect(images).toContain("if: steps.secrets.outputs.enabled == 'true'")
  })
})

describe('env files made from the templates (empty NAME= lines)', () => {
  it('the deploy-time scripts treat an empty URL as unset, not as the value', () => {
    for (const f of [
      'migrate',
      'db-bootstrap',
      'db-check',
      'db-export',
      'db-import',
      'staff',
      'external-games',
    ]) {
      const src = read(`packages/core/scripts/${f}.ts`)
      expect(src, f).not.toMatch(/process\.env\.\w+ \?\? process\.env\./)
    }
  })
})

describe('ingress without a domain: edge Workers through Workers VPC (ADR 0050)', () => {
  const wrangler = read('apps/edge/wrangler.jsonc')
  const install = read('deploy/selfhost/install.sh')

  it('uses the same Worker names in the installer and in wrangler.jsonc', () => {
    const names = [...wrangler.matchAll(/^\s+"name": "([a-z0-9-]+)"/gm)].map((m) => m[1])
    expect(names).toEqual(['scm-edge', 'scm-web', 'scm-api'])
    expect(install).toContain('EDGE_WEB_WORKER=scm-web')
    expect(install).toContain('EDGE_API_WORKER=scm-api')
  })

  it('binds each Worker to one VPC service whose id comes from the deploy environment', () => {
    expect(wrangler.match(/"vpc_services"/g)).toHaveLength(2)
    expect(wrangler).toContain('"service_id": "${EDGE_WEB_VPC_SERVICE_ID}"')
    expect(wrangler).toContain('"service_id": "${EDGE_API_VPC_SERVICE_ID}"')
    expect(wrangler).not.toMatch(/"routes"|"route"|"custom_domain"/)
  })

  it('never deploys the Workers from CI; the edge job only type-checks, lints and tests', () => {
    for (const f of ['ci.yml', 'images.yml', 'lighthouse.yml']) {
      const wf = read(`.github/workflows/${f}`)
      expect(wf, f).not.toMatch(
        /wrangler (deploy|login)|npx wrangler|@scm\/edge run deploy|CLOUDFLARE_API_TOKEN/,
      )
    }
    const ci = read('.github/workflows/ci.yml')
    const job = ci.split(/^ {2}edge:$/m)[1]!.split(/^ {2}[a-z-]+:$/m)[0]!
    expect(job.match(/pnpm --filter @scm\/edge (\w+)/g)).toEqual([
      'pnpm --filter @scm/edge typecheck',
      'pnpm --filter @scm/edge lint',
      'pnpm --filter @scm/edge test',
    ])
    expect(read('apps/edge/scripts/deploy.ts')).toMatch(/const WRANGLER = 'wrangler@\d+\.\d+\.\d+'/)
  })

  it('keeps container names free and opens no host port in self-host mode', () => {
    for (const f of [
      'deploy/compose.yml',
      'deploy/selfhost/compose.yml',
      '.github/ci/compose.smoke.yml',
      '.github/ci/compose.selfhost-smoke.yml',
    ]) {
      expect(read(f), f).not.toMatch(/container_name:/)
    }
    expect(overlay).not.toMatch(/^\s+ports:/m)
    expect(install).toContain('PROJECT_NAME=scm-prod')
  })
})
