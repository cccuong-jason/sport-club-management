import { spawn } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/*
 * The self-host scripts (ADR 0049) run against fakes: a fake GitHub API and raw file server for
 * pull-deploy.sh, fake pg_dump/pg_restore for the backup rotation, stub docker/systemctl for
 * the installer and deploy.sh. Nothing here touches Docker, systemd or the real home directory.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SHA_A = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)

type Run = { code: number | null; stdout: string; stderr: string }

function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: Record<string, string> } = {},
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()))
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `scm-${prefix}-`))
}

function stub(binDir: string, name: string, body: string) {
  mkdirSync(binDir, { recursive: true })
  writeFileSync(join(binDir, name), `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(join(binDir, name), 0o755)
}

const baseEnv = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  LANG: 'C',
  ...extra,
})

// --------------------------------------------------------------------------------------------
// pull-deploy.sh against a fake GitHub
// --------------------------------------------------------------------------------------------

type Reply = { status: number; body?: string; headers?: Record<string, string> }
type Seen = { url: string; headers: IncomingHttpHeaders }

class FakeGitHub {
  server: Server
  runs: Reply | ((req: Seen) => Reply) = { status: 500 }
  compare: Reply | ((req: Seen) => Reply) = { status: 500 }
  rawStatus = 200
  rawOverride = new Map<string, string>()
  requests: Seen[] = []
  base = ''

  constructor() {
    this.server = createServer((req, res) => {
      const seen = { url: req.url ?? '', headers: req.headers }
      this.requests.push(seen)
      if (seen.url.startsWith('/repos/')) {
        const handler = seen.url.startsWith('/repos/o/r/compare/') ? this.compare : this.runs
        const r = typeof handler === 'function' ? handler(seen) : handler
        res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers })
        res.end(r.body ?? '')
        return
      }
      const m = seen.url.match(/^\/raw\/o\/r\/([0-9a-f]{40})\/(.+)$/)
      if (m && this.rawStatus === 200) {
        const path = m[2]
        const body = this.rawOverride.get(path) ?? readFileSync(join(ROOT, path), 'utf8')
        res.writeHead(200)
        res.end(body)
        return
      }
      res.writeHead(m ? this.rawStatus : 404)
      res.end()
    })
  }

  async start() {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r))
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  apiRequests() {
    return this.requests.filter((r) => r.url.startsWith('/repos/'))
  }

  compareRequests() {
    return this.requests.filter((r) => r.url.startsWith('/repos/o/r/compare/'))
  }
}

type RunOver = Record<string, string | null>
const run1 = (sha: string, over: RunOver = {}) => ({
  head_sha: sha,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  ...over,
})
// Runs newest first, as GitHub lists them.
const runsList = (...runs: ReturnType<typeof run1>[]) =>
  JSON.stringify({ total_count: runs.length, workflow_runs: runs })
const runsBody = (sha: string, over: RunOver = {}) => runsList(run1(sha, over))
const compareBody = (status: string) => ({ status: 200, body: JSON.stringify({ status }) })

describe('selfhost/pull-deploy.sh', { timeout: 30_000 }, () => {
  const gh = new FakeGitHub()
  let dir: string

  beforeAll(() => gh.start())
  afterAll(() => new Promise<void>((r) => gh.server.close(() => r())))

  beforeEach(() => {
    dir = tmp('pull')
    mkdirSync(join(dir, 'selfhost'))
    copyFileSync(join(ROOT, 'deploy/selfhost/pull-deploy.sh'), join(dir, 'selfhost/pull-deploy.sh'))
    chmodSync(join(dir, 'selfhost/pull-deploy.sh'), 0o755)
    writeFileSync(join(dir, '.env'), 'SCM_GITHUB_REPO=o/r\n')
    // Stands in for deploy.sh: records the tag, exits with the code in deploy-rc.
    writeFileSync(
      join(dir, 'fake-deploy.sh'),
      [
        '#!/bin/sh',
        'here="$(dirname "$0")"',
        'echo "$1" >> "$here/deploy-calls"',
        'rc="$(cat "$here/deploy-rc" 2>/dev/null || echo 0)"',
        'if [ "$rc" = 0 ]; then mkdir -p "$here/.deploy"; echo "$1" >> "$here/.deploy/history"; fi',
        'exit "$rc"',
      ].join('\n'),
    )
    chmodSync(join(dir, 'fake-deploy.sh'), 0o755)
    // Stands in for docker: records the tag, the startup check, the arguments and the compose
    // file it saw (pull-deploy.sh runs it in the deploy directory).
    stub(
      join(dir, 'bin'),
      'docker',
      [
        'echo "$SCM_IMAGE_TAG $SCM_DB_STARTUP_CHECK $*" >> docker-calls',
        'cp compose.yml docker-saw.yml',
        'exit "$(cat docker-rc 2>/dev/null || echo 0)"',
      ].join('\n'),
    )
    gh.requests = []
    gh.rawStatus = 200
    gh.rawOverride.clear()
    gh.runs = { status: 200, body: runsBody(SHA_A), headers: { etag: '"e1"' } }
    gh.compare = compareBody('ahead')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const pull = (args: string[] = [], env: Record<string, string> = {}) =>
    run('bash', [join(dir, 'selfhost/pull-deploy.sh'), ...args], {
      env: baseEnv({
        PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
        GITHUB_API_URL: gh.base,
        GITHUB_RAW_URL: `${gh.base}/raw`,
        SCM_DEPLOY_CMD: join(dir, 'fake-deploy.sh'),
        ...env,
      }),
    })
  const dockerCalls = () =>
    existsSync(join(dir, 'docker-calls'))
      ? readFileSync(join(dir, 'docker-calls'), 'utf8').trim().split('\n')
      : []
  const deployCalls = () =>
    existsSync(join(dir, 'deploy-calls'))
      ? readFileSync(join(dir, 'deploy-calls'), 'utf8').trim().split('\n')
      : []
  const state = (f: string) => readFileSync(join(dir, '.deploy', f), 'utf8').trim()

  it('deploys the newest good commit of main with the deploy files of that commit', async () => {
    const r = await pull()
    expect(r.code, r.stderr).toBe(0)
    expect(deployCalls()).toEqual([`sha-${SHA_A}`])
    const api = gh.apiRequests()[0]!
    expect(api.url).toBe(
      '/repos/o/r/actions/workflows/images.yml/runs?branch=main&event=push&per_page=20',
    )
    expect(api.headers.authorization).toBeUndefined()
    expect(api.headers['if-none-match']).toBeUndefined()
    // Every file of the manifest arrived, with its mode.
    const manifest = readFileSync(join(ROOT, 'deploy/selfhost/files.txt'), 'utf8')
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split(' '))
    for (const [src, dest, mode] of manifest) {
      expect(readFileSync(join(dir, dest!), 'utf8'), dest).toBe(
        readFileSync(join(ROOT, src!), 'utf8'),
      )
      expect((statSync(join(dir, dest!)).mode & 0o777).toString(8), dest).toBe(mode)
    }
    expect(state('pull-attempted')).toBe(SHA_A)
    expect(state('pull-etag')).toBe('"e1"')
    expect(existsSync(join(dir, '.deploy/pull-backoff'))).toBe(false)
    // Nothing deployed yet: nothing to compare with.
    expect(gh.compareRequests()).toEqual([])
  })

  it('does nothing when the newest good commit already runs, and asks with the ETag', async () => {
    await pull()
    gh.runs = (req) =>
      req.headers['if-none-match'] === '"e1"'
        ? { status: 304 }
        : { status: 200, body: runsBody(SHA_B) }
    const r = await pull()
    expect(r.code, r.stderr).toBe(0)
    expect(deployCalls()).toEqual([`sha-${SHA_A}`])
    expect(gh.apiRequests()[1]!.headers['if-none-match']).toBe('"e1"')
  })

  it('deploys a newer commit', async () => {
    await pull()
    gh.runs = { status: 200, body: runsBody(SHA_B), headers: { etag: '"e2"' } }
    await pull()
    expect(deployCalls()).toEqual([`sha-${SHA_A}`, `sha-${SHA_B}`])
    expect(gh.compareRequests().map((r) => r.url)).toEqual([
      `/repos/o/r/compare/${SHA_A}...${SHA_B}?per_page=1`,
    ])
  })

  it.each(['behind', 'identical'])(
    'never deploys a commit GitHub compares as %s the deployed one, and logs it once',
    async (relation) => {
      await pull()
      gh.runs = { status: 200, body: runsBody(SHA_B), headers: { etag: '"e2"' } }
      gh.compare = compareBody(relation)
      const first = await pull()
      expect(first.code, first.stderr).toBe(0)
      expect(first.stderr).toContain(`not deploying sha-${SHA_B}`)
      expect(first.stderr).toContain(relation)
      // The answer is cached: no second comparison, no second log line, even with --force.
      const second = await pull()
      expect(second.stderr).not.toContain('not deploying')
      await pull(['--force'])
      expect(gh.compareRequests()).toHaveLength(1)
      expect(deployCalls()).toEqual([`sha-${SHA_A}`])
      expect((await pull(['--dry-run'])).stderr).toContain(`not deploying sha-${SHA_B}`)
    },
  )

  it.each([
    ['diverged', compareBody('diverged')],
    ['unknown', { status: 404 }],
  ] as const)(
    'deploys a commit that is %s from the deployed one only with --force',
    async (_, reply) => {
      await pull()
      gh.runs = { status: 200, body: runsBody(SHA_B), headers: { etag: '"e2"' } }
      gh.compare = reply
      const r = await pull()
      expect(r.code, r.stderr).toBe(0)
      expect(r.stderr).toContain('--force deploys it')
      expect(deployCalls()).toEqual([`sha-${SHA_A}`])
      const forced = await pull(['--force'])
      expect(forced.code, forced.stderr).toBe(0)
      expect(deployCalls()).toEqual([`sha-${SHA_A}`, `sha-${SHA_B}`])
    },
  )

  it('backs off when the comparison fails, and deploys nothing', async () => {
    await pull()
    gh.runs = { status: 200, body: runsBody(SHA_B), headers: { etag: '"e2"' } }
    const now = 1_800_000_000
    gh.compare = { status: 502 }
    await pull([], { SCM_NOW: String(now) })
    expect(state('pull-backoff')).toBe(`${now + 300} 1`)
    gh.compare = { status: 200, body: '{"files":[]}' }
    await pull([], { SCM_NOW: String(now + 301) })
    expect(state('pull-backoff')).toBe(`${now + 301 + 300} 1`)
    expect(deployCalls()).toEqual([`sha-${SHA_A}`])
  })

  it('waits while the run of the newest commit is queued or in progress, a re-run included', async () => {
    // 19 Dec 2026: B runs; its Images run is re-run; the older A must not be deployed meanwhile.
    gh.runs = { status: 200, body: runsBody(SHA_B) }
    await pull()
    for (const status of ['queued', 'in_progress']) {
      gh.runs = {
        status: 200,
        body: runsList(run1(SHA_B, { status, conclusion: null }), run1(SHA_A)),
      }
      const r = await pull()
      expect(r.code, r.stderr).toBe(0)
      expect(r.stderr).toContain(`newest commit ${SHA_B} is ${status}; waiting`)
    }
    // Nothing deployed yet: wait for the newest commit too, rather than take an older one.
    rmSync(join(dir, '.deploy'), { recursive: true })
    await pull()
    expect(deployCalls()).toEqual([`sha-${SHA_B}`])
    expect(gh.compareRequests()).toEqual([])
  })

  it('takes the newest successful commit when the run of the newest one failed', async () => {
    gh.runs = {
      status: 200,
      body: runsList(run1(SHA_B, { conclusion: 'failure' }), run1(SHA_A)),
    }
    await pull()
    expect(deployCalls()).toEqual([`sha-${SHA_A}`])
  })

  it('--force deploys the running commit again, with its deploy files', async () => {
    await pull()
    rmSync(join(dir, 'compose.yml'))
    const r = await pull(['--force'])
    expect(r.code, r.stderr).toBe(0)
    expect(r.stderr).toContain('again (--force)')
    expect(deployCalls()).toEqual([`sha-${SHA_A}`, `sha-${SHA_A}`])
    expect(readFileSync(join(dir, 'compose.yml'), 'utf8')).toBe(
      readFileSync(join(ROOT, 'deploy/compose.yml'), 'utf8'),
    )
    expect(gh.compareRequests()).toEqual([])
  })

  it.each([1, 3])('puts the previous deploy files back when deploy.sh exits %i', async (rc) => {
    await pull()
    const original = readFileSync(join(dir, 'compose.yml'), 'utf8')
    gh.runs = { status: 200, body: runsBody(SHA_B), headers: { etag: '"e2"' } }
    gh.rawOverride.set('deploy/compose.yml', 'services: {}\n')
    const manifest = readFileSync(join(ROOT, 'deploy/selfhost/files.txt'), 'utf8')
    gh.rawOverride.set('deploy/selfhost/files.txt', `${manifest}deploy/compose.yml extra.yml 644\n`)
    // The stand-in deploy.sh sees the new files.
    writeFileSync(
      join(dir, 'fake-deploy.sh'),
      `#!/bin/sh\ncp "$(dirname "$0")/compose.yml" "$(dirname "$0")/seen.yml"\nexit ${rc}\n`,
    )
    await pull()
    expect(readFileSync(join(dir, 'seen.yml'), 'utf8')).toBe('services: {}\n')
    expect(readFileSync(join(dir, 'compose.yml'), 'utf8')).toBe(original)
    expect(readFileSync(join(dir, 'selfhost/files.txt'), 'utf8')).toBe(manifest)
    expect((statSync(join(dir, 'deploy.sh')).mode & 0o777).toString(8)).toBe('755')
    expect(existsSync(join(dir, 'extra.yml'))).toBe(false)
    expect(readdirSync(dir).filter((f) => f.endsWith('.new'))).toEqual([])
    if (rc === 1) {
      // deploy.sh rolled back to A with the new files: A starts again with the restored ones.
      expect(dockerCalls()).toEqual([
        `sha-${SHA_A} false compose up -d --remove-orphans api worker caddy`,
      ])
      expect(readFileSync(join(dir, 'docker-saw.yml'), 'utf8')).toBe(original)
    } else {
      // Exit 2, 3 or 4: deploy.sh started nothing, so nothing is started again.
      expect(dockerCalls()).toEqual([])
    }
  })

  it('starts the previous tag again with the services of .env, under the deploy lock', async () => {
    writeFileSync(
      join(dir, '.env'),
      'SCM_GITHUB_REPO=o/r\nSCM_SERVICES="db api worker web cloudflared"\n',
    )
    await pull()
    gh.runs = { status: 200, body: runsBody(SHA_B), headers: { etag: '"e2"' } }
    writeFileSync(join(dir, 'deploy-rc'), '1')
    writeFileSync(join(dir, 'docker-rc'), '1')
    const r = await pull()
    expect(r.code).toBe(1)
    expect(dockerCalls()).toEqual([
      `sha-${SHA_A} false compose up -d --remove-orphans db api worker web cloudflared`,
    ])
    expect(r.stderr).toContain('investigate now')

    // While another deploy holds deploy.sh's lock, nothing is started; the log says so.
    rmSync(join(dir, 'docker-calls'))
    rmSync(join(dir, '.deploy/pull-attempted'))
    // Held for longer than the pull can take on a slow runner (3 s was not); its own process
    // group, so killing it also ends the sleep that keeps the lock.
    const holder = spawn('flock', [join(dir, '.deploy/deploy.lock'), 'sleep', '60'], {
      detached: true,
      stdio: 'ignore',
    })
    await new Promise((res) => setTimeout(res, 300))
    const locked = await pull().finally(() => process.kill(-holder.pid!, 'SIGKILL'))
    expect(locked.code).toBe(1)
    expect(locked.stderr).toContain('another deploy is running')
    expect(dockerCalls()).toEqual([])
  })

  it('starts nothing again when there was no previous tag or the same one failed', async () => {
    writeFileSync(join(dir, 'deploy-rc'), '1')
    expect((await pull()).code).toBe(1)
    writeFileSync(join(dir, 'deploy-rc'), '0')
    await pull(['--force'])
    writeFileSync(join(dir, 'deploy-rc'), '1')
    expect((await pull(['--force'])).code).toBe(1)
    expect(deployCalls()).toEqual([`sha-${SHA_A}`, `sha-${SHA_A}`, `sha-${SHA_A}`])
    expect(dockerCalls()).toEqual([])
  })

  it('tries again a commit whose deploy was interrupted (power loss, kill)', async () => {
    mkdirSync(join(dir, '.deploy'))
    writeFileSync(join(dir, '.deploy/pull-inflight'), `${SHA_A}\n`)
    const r = await pull()
    expect(r.stderr).toContain('was interrupted')
    expect(deployCalls()).toEqual([`sha-${SHA_A}`])
    expect(existsSync(join(dir, '.deploy/pull-inflight'))).toBe(false)
  })

  it('does not retry a commit whose deploy failed until --force', async () => {
    writeFileSync(join(dir, 'deploy-rc'), '1')
    const first = await pull()
    expect(first.code).toBe(1)
    expect(first.stderr).toContain('not retried')
    const second = await pull()
    expect(second.code).toBe(0)
    expect(deployCalls()).toHaveLength(1)
    writeFileSync(join(dir, 'deploy-rc'), '0')
    await pull(['--force'])
    expect(deployCalls()).toEqual([`sha-${SHA_A}`, `sha-${SHA_A}`])
  })

  it.each([2, 3, 4])(
    'retries after a back-off when deploy.sh exits %i (nothing changed)',
    async (rc) => {
      writeFileSync(join(dir, 'deploy-rc'), String(rc))
      const now = 1_800_000_000
      await pull([], { SCM_NOW: String(now) })
      expect(existsSync(join(dir, '.deploy/pull-attempted'))).toBe(false)
      expect(state('pull-backoff')).toBe(`${now + 300} 1`)
      gh.requests = []
      await pull([], { SCM_NOW: String(now + 100) })
      expect(gh.requests).toEqual([])
      writeFileSync(join(dir, 'deploy-rc'), '0')
      await pull([], { SCM_NOW: String(now + 301) })
      expect(deployCalls()).toEqual([`sha-${SHA_A}`, `sha-${SHA_A}`])
      expect(existsSync(join(dir, '.deploy/pull-backoff'))).toBe(false)
    },
  )

  it('backs off exponentially on API errors, capped at an hour, and never deploys', async () => {
    gh.runs = { status: 502 }
    const now = 1_800_000_000
    const expected = [300, 600, 1200, 2400, 3600, 3600]
    let t = now
    for (const [i, delay] of expected.entries()) {
      await pull([], { SCM_NOW: String(t) })
      expect(state('pull-backoff')).toBe(`${t + delay} ${i + 1}`)
      t += delay
    }
    expect(deployCalls()).toEqual([])
  })

  it('waits for the rate limit reset on 403 and 429', async () => {
    const now = 1_800_000_000
    gh.runs = { status: 403, headers: { 'x-ratelimit-reset': String(now + 2000) } }
    await pull([], { SCM_NOW: String(now) })
    expect(state('pull-backoff')).toBe(`${now + 2000} 1`)
    rmSync(join(dir, '.deploy/pull-backoff'))
    gh.runs = { status: 429, headers: { 'retry-after': '900' } }
    await pull([], { SCM_NOW: String(now) })
    expect(state('pull-backoff')).toBe(`${now + 900} 1`)
  })

  it('ignores runs that are not a successful push to main, and malformed answers', async () => {
    gh.runs = { status: 200, body: runsBody(SHA_A, { head_branch: 'feature' }) }
    expect((await pull()).stderr).toContain('no successful images.yml run')
    gh.runs = { status: 200, body: runsBody(SHA_A, { conclusion: 'failure' }) }
    await pull()
    gh.runs = { status: 200, body: runsBody('not-a-sha') }
    expect((await pull()).stderr).toContain('unexpected commit id')
    rmSync(join(dir, '.deploy/pull-backoff'))
    gh.runs = { status: 200, body: '<html>' }
    await pull()
    expect(deployCalls()).toEqual([])
  })

  it('refuses a manifest line that leaves the deploy directory, and deploys nothing', async () => {
    gh.rawOverride.set('deploy/selfhost/files.txt', 'deploy/compose.yml ../escape.yml 644\n')
    const r = await pull()
    expect(r.stderr).toContain('bad line in files.txt')
    expect(deployCalls()).toEqual([])
    expect(existsSync(join(dir, '../escape.yml'))).toBe(false)
    expect(existsSync(join(dir, '.deploy/pull-backoff'))).toBe(true)
  })

  it('does not deploy when a deploy file cannot be downloaded', async () => {
    gh.rawStatus = 404
    await pull()
    expect(deployCalls()).toEqual([])
    expect(existsSync(join(dir, 'compose.yml'))).toBe(false)
  })

  it('--dry-run reports the decision and changes nothing', async () => {
    const r = await pull(['--dry-run'])
    expect(r.code).toBe(0)
    expect(r.stderr).toContain(`would deploy sha-${SHA_A}`)
    expect(deployCalls()).toEqual([])
    expect(existsSync(join(dir, 'compose.yml'))).toBe(false)
  })

  it('exits quietly while another run holds the lock', async () => {
    mkdirSync(join(dir, '.deploy'))
    const holder = spawn('flock', [join(dir, '.deploy/pull.lock'), 'sleep', '3'])
    await new Promise((r) => setTimeout(r, 300))
    const r = await pull()
    holder.kill()
    expect(r.code).toBe(0)
    expect(r.stderr).toContain('another pull-deploy is running')
    expect(gh.requests).toEqual([])
  })

  it('rejects a repository setting that is not owner/name', async () => {
    writeFileSync(join(dir, '.env'), 'SCM_GITHUB_REPO=o/r/../../x\n')
    expect((await pull()).code).toBe(2)
    expect(gh.requests).toEqual([])
  })
})

// --------------------------------------------------------------------------------------------
// pg-backup.sh: rotation, readability check, restore guards
// --------------------------------------------------------------------------------------------

describe('selfhost/pg-backup.sh', { timeout: 30_000 }, () => {
  let dir: string
  let bin: string
  let backups: string

  beforeEach(() => {
    dir = tmp('backup')
    bin = join(dir, 'bin')
    backups = join(dir, 'backups')
    stub(
      bin,
      'pg_dump',
      'for a in "$@"; do case "$a" in --file=*) echo dump > "${a#--file=}" ;; esac; done\necho "pg_dump $*" >> "$CALLS"',
    )
    stub(bin, 'pg_restore', 'echo "pg_restore $*" >> "$CALLS"\nexit "${RESTORE_RC:-0}"')
    stub(bin, 'psql', 'echo "psql $*" >> "$CALLS"\necho "${PSQL_OUT:-}"')
    stub(bin, 'createdb', 'echo "createdb $*" >> "$CALLS"')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const backup = (args: string[], env: Record<string, string> = {}) =>
    run('bash', [join(ROOT, 'deploy/selfhost/pg-backup.sh'), ...args], {
      env: baseEnv({
        PATH: `${bin}:${process.env.PATH}`,
        BACKUP_DIR: backups,
        CALLS: join(dir, 'calls'),
        PGDATABASE: 'scm',
        POSTGRES_PASSWORD: 'p',
        ...env,
      }),
    })
  const list = (sub: string) => readdirSync(join(backups, sub)).sort()
  const seed = (sub: string, days: number[], ageDays: number) => {
    mkdirSync(join(backups, sub), { recursive: true })
    for (const d of days) {
      const f = join(backups, sub, `scm-202001${String(d).padStart(2, '0')}T000000Z.dump`)
      writeFileSync(f, 'old')
      const t = Date.now() / 1000 - ageDays * 86400
      utimesSync(f, t, t)
    }
  }

  it('keeps the 7 newest daily and 4 newest weekly dumps, adding a weekly when the last is a week old', async () => {
    seed('daily', [1, 2, 3, 4, 5, 6, 7, 8, 9], 3)
    seed('weekly', [1, 8, 15, 22, 29], 8)
    const r = await backup(['backup'])
    expect(r.code, r.stderr).toBe(0)
    const daily = list('daily')
    expect(daily).toHaveLength(7)
    expect(daily.slice(0, 6)).toEqual([4, 5, 6, 7, 8, 9].map((d) => `scm-2020010${d}T000000Z.dump`))
    const newest = daily[6]!
    expect(newest).toMatch(/^scm-\d{8}T\d{6}Z\.dump$/)
    expect(list('weekly')).toEqual([
      'scm-20200115T000000Z.dump',
      'scm-20200122T000000Z.dump',
      'scm-20200129T000000Z.dump',
      newest,
    ])
    expect(r.stdout).toContain('"event":"backup_done"')
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toMatch(/pg_restore --list .*\.tmp/)
  })

  it('adds no weekly copy while the last one is younger than a week', async () => {
    seed('weekly', [1], 2)
    await backup(['backup'])
    expect(list('weekly')).toEqual(['scm-20200101T000000Z.dump'])
    expect(list('daily')).toHaveLength(1)
  })

  it('keeps nothing of a dump pg_restore cannot read', async () => {
    const r = await backup(['backup'], { RESTORE_RC: '1' })
    expect(r.code).not.toBe(0)
    expect(list('daily')).toEqual([])
    expect(list('weekly')).toEqual([])
  })

  it('restores only a listed dump into a new database, never over scm', async () => {
    seed('daily', [1], 0)
    const name = 'daily/scm-20200101T000000Z.dump'
    expect((await backup(['restore', '../etc/passwd', 'x'])).code).not.toBe(0)
    expect((await backup(['restore', name, 'scm'])).code).not.toBe(0)
    expect((await backup(['restore', name, 'Bad-Name'])).code).not.toBe(0)
    expect((await backup(['restore', name, 'scm_copy'], { PSQL_OUT: '1' })).code).not.toBe(0)
    const ok = await backup(['restore', name, 'scm_copy'])
    expect(ok.code, ok.stderr).toBe(0)
    const calls = readFileSync(join(dir, 'calls'), 'utf8')
    expect(calls).toContain('createdb --template=template0 --owner=scm scm_copy')
    expect(calls).toContain(`pg_restore --exit-on-error --dbname=scm_copy ${backups}/${name}`)
    expect(ok.stdout).toContain('"event":"restore_done"')
  })
})

// --------------------------------------------------------------------------------------------
// install.sh: layout, modes, generated secrets, idempotence
// --------------------------------------------------------------------------------------------

describe('selfhost/install.sh', { timeout: 60_000 }, () => {
  let home: string
  let bin: string
  let target: string

  beforeEach(() => {
    home = tmp('install')
    bin = join(home, 'bin')
    target = join(home, 'scm-prod')
    for (const c of ['docker', 'systemctl', 'loginctl']) {
      stub(bin, c, `echo "${c} $*" >> "${home}/calls"\n[ "${c}" = loginctl ] && echo yes\nexit 0`)
    }
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const install = (args: string[] = []) =>
    run('bash', [join(ROOT, 'deploy/selfhost/install.sh'), '--dir', target, '--offline', ...args], {
      env: baseEnv({
        PATH: `${bin}:${process.env.PATH}`,
        HOME: home,
        XDG_CONFIG_HOME: join(home, '.config'),
      }),
    })
  const envOf = (f: string) =>
    Object.fromEntries(
      readFileSync(join(target, f), 'utf8')
        .split('\n')
        .filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    )
  const ENV_FILES = [
    '.env',
    'db.env',
    'api.env',
    'worker.env',
    'web.env',
    'tunnel.env',
    'backup.env',
  ]

  it('lays out the deploy directory with 0600 env files and consistent generated secrets', async () => {
    const r = await install()
    expect(r.code, r.stderr).toBe(0)
    expect(statSync(target).mode & 0o777).toBe(0o700)
    for (const f of ENV_FILES) expect(statSync(join(target, f)).mode & 0o777, f).toBe(0o600)
    expect((statSync(join(target, 'deploy.sh')).mode & 0o777).toString(8)).toBe('755')
    expect(existsSync(join(target, 'selfhost/compose.yml'))).toBe(true)

    const db = envOf('db.env')
    const api = envOf('api.env')
    const worker = envOf('worker.env')
    const web = envOf('web.env')
    const hex = /^[0-9a-f]{64}$/
    expect(db.POSTGRES_PASSWORD).toMatch(hex)
    expect(db.SCM_DB_APP_PASSWORD).toMatch(hex)
    expect(db.POSTGRES_PASSWORD).not.toBe(db.SCM_DB_APP_PASSWORD)
    const url = `postgres://scm:${db.SCM_DB_APP_PASSWORD}@db:5432/scm`
    for (const e of [api, worker, web]) expect(e.DATABASE_URL).toBe(url)
    expect(api.INTERNAL_SERVICE_TOKEN).toMatch(hex)
    expect(worker.INTERNAL_SERVICE_TOKEN).toBe(api.INTERNAL_SERVICE_TOKEN)
    expect(worker.SMS_WEBHOOK_TOKEN).toBe(api.SMS_WEBHOOK_TOKEN)
    expect(worker.SEO_REVALIDATE_SECRET).toBe(web.SEO_REVALIDATE_SECRET)
    expect(api.INTERNAL_OPERATOR_TOKENS).toMatch(/^owner:[0-9a-f]{64}$/)
    expect(api.VENUE_CLAIM_CODE_SECRET).toMatch(hex)
    expect(api.PHONE_VERIFICATION_SECRET).toMatch(hex)
    expect(Buffer.from(web.VOTE_ENC_KEY!, 'base64')).toHaveLength(32)
    expect(worker.INGEST_URL).toBe('http://api:4000')
    expect(worker.SEO_REVALIDATE_URL).toBe('http://web:3000/api/revalidate')
    expect(envOf('.env')).toMatchObject({
      COMPOSE_FILE: 'compose.yml:selfhost/compose.yml',
      COMPOSE_PROJECT_NAME: 'scm-prod',
      SCM_SERVICES: '"db api worker web cloudflared"',
      INGRESS: 'workers-vpc',
      PUBLIC_WEB_URL: '',
    })
    expect(r.stdout).toContain(
      '[required] public URLs: run install.sh again with --workers-subdomain',
    )
    expect(r.stdout).toContain('pnpm --filter @scm/edge run deploy')
    // Owner-supplied values stay empty, and are listed.
    expect(envOf('tunnel.env').TUNNEL_TOKEN).toBe('')
    expect(api.CLERK_SECRET_KEY).toBe('')
    expect(r.stdout).toMatch(/\[required\] tunnel\.env\s+TUNNEL_TOKEN/)

    // No generated secret reaches the terminal.
    const printed = r.stdout + r.stderr
    for (const v of [
      db.POSTGRES_PASSWORD,
      db.SCM_DB_APP_PASSWORD,
      api.INTERNAL_SERVICE_TOKEN,
      web.VOTE_ENC_KEY,
      web.SEO_REVALIDATE_SECRET,
    ]) {
      expect(printed).not.toContain(v)
    }

    // Units point at the deploy directory; the timers are enabled.
    const unit = readFileSync(join(home, '.config/systemd/user/scm-deploy.service'), 'utf8')
    expect(unit).toContain(`ExecStart=${target}/selfhost/pull-deploy.sh`)
    expect(unit).not.toContain('@SCM_DIR@')
    expect(readFileSync(join(home, 'calls'), 'utf8')).toContain(
      'systemctl --user enable --now scm-deploy.timer scm-backup.timer',
    )
  })

  it('is idempotent and never overwrites a value that is set', async () => {
    await install()
    const api = join(target, 'api.env')
    writeFileSync(
      api,
      readFileSync(api, 'utf8').replace(/^CLERK_SECRET_KEY=$/m, 'CLERK_SECRET_KEY=sk_test_x'),
    )
    // A name a newer template added (simulated by removing it) comes back empty.
    writeFileSync(api, readFileSync(api, 'utf8').replace(/^SENTRY_DSN=\n/m, ''))
    const before = Object.fromEntries(ENV_FILES.map((f) => [f, envOf(f)]))
    const r = await install()
    expect(r.code, r.stderr).toBe(0)
    expect(r.stderr).toContain('api.env: added 1 new names')
    for (const f of ENV_FILES) {
      const { SENTRY_DSN, ...rest } = envOf(f)
      const { SENTRY_DSN: _old, ...prev } = before[f]!
      expect(rest, f).toEqual(prev)
      if (f === 'api.env') expect(SENTRY_DSN).toBe('')
    }
    expect(envOf('api.env').CLERK_SECRET_KEY).toBe('sk_test_x')
    expect(statSync(api).mode & 0o777).toBe(0o600)
  })

  it('keeps the router on when selfhost/router.sh turned it on', async () => {
    await install()
    expect(envOf('.env').SCM_SERVICES).toBe('"db api worker web cloudflared"')
    const env = join(target, '.env')
    writeFileSync(env, readFileSync(env, 'utf8').replace(/^(SCM_SERVICES=.*)"$/m, '$1 router"'))
    const r = await install()
    expect(r.code, r.stderr).toBe(0)
    expect(envOf('.env').SCM_SERVICES).toBe('"db api worker web cloudflared router"')
  })

  it('refuses a directory inside a git checkout, and root', async () => {
    const r = await run(
      'bash',
      [
        join(ROOT, 'deploy/selfhost/install.sh'),
        '--dir',
        join(ROOT, 'tmp-scm-prod'),
        '--offline',
        '--no-systemd',
      ],
      {
        env: baseEnv({ PATH: `${bin}:${process.env.PATH}`, HOME: home }),
      },
    )
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('inside a git checkout')
    expect(existsSync(join(ROOT, 'tmp-scm-prod'))).toBe(false)
  })

  it('workers-vpc: derives both origins from the workers.dev subdomain and sets the app URLs', async () => {
    const r = await install(['--no-systemd', '--workers-subdomain', 'owner-abc'])
    expect(r.code, r.stderr).toBe(0)
    const site = 'https://scm-web.owner-abc.workers.dev'
    const api = 'https://scm-api.owner-abc.workers.dev'
    expect(envOf('.env')).toMatchObject({
      INGRESS: 'workers-vpc',
      PUBLIC_WEB_URL: site,
      PUBLIC_API_URL: api,
    })
    expect(envOf('api.env')).toMatchObject({
      NEXT_PUBLIC_APP_URL: site,
      CLERK_AUTHORIZED_PARTIES: site,
      SMS_CALLBACK_BASE_URL: api,
    })
    expect(envOf('web.env').NEXT_PUBLIC_APP_URL).toBe(site)
    expect(envOf('worker.env').SMS_CALLBACK_BASE_URL).toBe(api)
    expect(r.stdout).toContain(`NEXT_PUBLIC_APP_URL=${site}`)
    expect(r.stdout).toContain('hostname web, http port 3000')
    // A second run without options keeps them.
    expect((await install(['--no-systemd'])).code).toBe(0)
    expect(envOf('.env').PUBLIC_WEB_URL).toBe(site)
  })

  it('switches to cloudflared-hostname and back, keeping origins and compose files you added', async () => {
    await install(['--no-systemd', '--workers-subdomain', 'owner-abc'])
    const edit = (f: string, from: RegExp, to: string) =>
      writeFileSync(join(target, f), readFileSync(join(target, f), 'utf8').replace(from, to))
    edit('.env', /^COMPOSE_FILE=(.*)$/m, 'COMPOSE_FILE=$1:local.yml')
    edit(
      'api.env',
      /^CLERK_AUTHORIZED_PARTIES=(.*)$/m,
      'CLERK_AUTHORIZED_PARTIES=$1,https://h5.example',
    )
    const secrets = envOf('db.env')

    // Switching without the new origin clears the old ones rather than leaving them behind.
    let r = await install(['--no-systemd', '--ingress', 'cloudflared-hostname'])
    expect(r.code, r.stderr).toBe(0)
    expect(envOf('.env')).toMatchObject({ INGRESS: 'cloudflared-hostname', PUBLIC_WEB_URL: '' })
    expect(r.stdout).toContain('--web-url https://<site>')

    r = await install(['--no-systemd', '--web-url', 'https://sanchuan.example/'])
    expect(r.code, r.stderr).toBe(0)
    expect(envOf('.env')).toMatchObject({
      INGRESS: 'cloudflared-hostname',
      PUBLIC_WEB_URL: 'https://sanchuan.example',
      PUBLIC_API_URL: 'https://api.sanchuan.example',
      COMPOSE_FILE: 'compose.yml:selfhost/compose.yml:local.yml',
    })
    expect(envOf('api.env').CLERK_AUTHORIZED_PARTIES).toBe(
      'https://sanchuan.example,https://h5.example',
    )
    expect(envOf('web.env').NEXT_PUBLIC_APP_URL).toBe('https://sanchuan.example')
    expect(r.stdout).toMatch(/sanchuan\.example -> http:\/\/web:3000/)
    expect(r.stdout).toMatch(/api\.sanchuan\.example -> http:\/\/api:4000/)

    r = await install([
      '--no-systemd',
      '--ingress',
      'workers-vpc',
      '--workers-subdomain',
      'owner-abc',
    ])
    expect(r.code, r.stderr).toBe(0)
    expect(envOf('api.env').CLERK_AUTHORIZED_PARTIES).toBe(
      'https://scm-web.owner-abc.workers.dev,https://h5.example',
    )
    expect(envOf('db.env')).toEqual(secrets)
  })

  it('refuses an unknown ingress, a bad subdomain and a URL that is not an https origin', async () => {
    for (const args of [
      ['--ingress', 'tailscale'],
      ['--workers-subdomain', 'a.b'],
      ['--ingress', 'cloudflared-hostname', '--web-url', 'http://sanchuan.example'],
      ['--ingress', 'cloudflared-hostname', '--web-url', 'https://sanchuan.example/vi'],
    ]) {
      const r = await install(['--no-systemd', ...args])
      expect(r.code, args.join(' ')).toBe(1)
    }
  })

  it('--no-systemd writes no units', async () => {
    const r = await install(['--no-systemd'])
    expect(r.code, r.stderr).toBe(0)
    expect(existsSync(join(home, '.config/systemd'))).toBe(false)
  })
})

// --------------------------------------------------------------------------------------------
// deploy.sh: services per mode, exit codes, migrate before start (stub docker)
// --------------------------------------------------------------------------------------------

describe('selfhost/router.sh', { timeout: 30_000 }, () => {
  let dir: string
  let bin: string

  beforeEach(() => {
    dir = tmp('router')
    bin = join(dir, 'bin')
    mkdirSync(join(dir, 'selfhost'))
    mkdirSync(join(dir, '.deploy'))
    writeFileSync(join(dir, '.deploy/history'), 'sha-1\n')
    copyFileSync(join(ROOT, 'deploy/selfhost/router.sh'), join(dir, 'selfhost/router.sh'))
    writeFileSync(join(dir, '.env'), ENV)
    writeFileSync(join(dir, 'api.env'), 'A=1\nROUTER_URL=\n')
    writeFileSync(join(dir, 'web.env'), 'B=2\n')
    stub(
      bin,
      'docker',
      [
        `echo "$*" >> "${dir}/calls"`,
        'case "$*" in',
        '  *router-build*) exit "${BUILD_RC:-0}" ;;',
        '  *" up -d --wait "*) exit "${UP_RC:-0}" ;;',
        '  *" ps -q "*) echo "${RUNNING:-}" ;;',
        'esac',
      ].join('\n'),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const ENV =
    'COMPOSE_FILE=compose.yml:selfhost/compose.yml:local.yml\nSCM_SERVICES="db api worker web cloudflared"\n'
  const router = (args: string[], env: Record<string, string> = {}) =>
    run('bash', [join(dir, 'selfhost/router.sh'), ...args], {
      env: baseEnv({ PATH: `${bin}:${process.env.PATH}`, ...env }),
    })
  const file = (f: string) => readFileSync(join(dir, f), 'utf8')

  it('on: builds, starts it, then tells the apps; off: the other way round', async () => {
    const on = await router(['on'])
    expect(on.code, on.stderr).toBe(0)
    expect(file('.env')).toContain('SCM_SERVICES="db api worker web cloudflared router"')
    expect(file('api.env')).toBe('A=1\nROUTER_URL=http://router:8002\n')
    expect(file('web.env')).toBe('B=2\nROUTER_URL=http://router:8002\n')
    expect(statSync(join(dir, 'api.env')).mode & 0o777).toBe(0o600)
    const calls = file('calls')
    const at = (s: string) => calls.indexOf(s)
    expect(at('run --rm -T router-build')).toBeGreaterThanOrEqual(0)
    expect(at('up -d --wait')).toBeGreaterThan(at('router-build'))
    expect(at('up -d --no-deps api web')).toBeGreaterThan(at('up -d --wait'))
    // Twice names it once.
    await router(['on'])
    expect(file('.env')).toContain(
      'COMPOSE_FILE=compose.yml:selfhost/compose.yml:local.yml:selfhost/router.yml\n',
    )
    expect(file('.env').match(/router/g)).toHaveLength(2)

    const off = await router(['off'])
    expect(off.code, off.stderr).toBe(0)
    expect(file('.env').split('\n').sort()).toEqual(ENV.split('\n').sort())
    expect(file('api.env')).toBe('A=1\nROUTER_URL=\n')
  })

  it('changes nothing for the apps when the build or the start fails', async () => {
    for (const fails of ['BUILD_RC', 'UP_RC']) {
      expect((await router(['on'], { [fails]: '1' })).code).not.toBe(0)
      expect(file('.env')).not.toContain('router')
      expect(file('api.env')).toBe('A=1\nROUTER_URL=\n')
    }
  })

  it('build restarts a running router only', async () => {
    await router(['build', '--force'])
    expect(file('calls')).toContain('router-build --force')
    expect(file('calls')).not.toContain('restart router')
    await router(['build'], { RUNNING: 'abc' })
    expect(file('calls')).toContain('restart router')
  })

  it('waits its turn behind a deploy', async () => {
    const holder = spawn('flock', [join(dir, '.deploy/deploy.lock'), 'sleep', '3'])
    await new Promise((r) => setTimeout(r, 300))
    const r = await router(['on'])
    holder.kill()
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('a deploy is running')
  })
})

describe('deploy/deploy.sh', { timeout: 30_000 }, () => {
  let dir: string
  let bin: string

  beforeEach(() => {
    dir = tmp('deploy')
    bin = join(dir, 'bin')
    copyFileSync(join(ROOT, 'deploy/deploy.sh'), join(dir, 'deploy.sh'))
    chmodSync(join(dir, 'deploy.sh'), 0o755)
    for (const f of ['compose.yml', 'api.env', 'worker.env', 'db.env', 'web.env']) {
      writeFileSync(join(dir, f), '')
    }
    writeFileSync(join(dir, 'tunnel.env'), 'TUNNEL_TOKEN=t\n')
    writeFileSync(join(dir, '.env'), 'SCM_SERVICES="db api worker web cloudflared"\n')
    stub(
      bin,
      'docker',
      [
        `echo "docker $*" >> "${dir}/calls"`,
        'case "$*" in',
        '  *" pull "*) exit "${PULL_RC:-0}" ;;',
        "  *'{{.Health}}'*) echo healthy ;;",
        "  *'{{.State}}'*) echo running ;;",
        '  *" logs "*) echo \'{"event":"worker_started"}\' ;;',
        'esac',
        'exit 0',
      ].join('\n'),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const deploy = (args: string[], env: Record<string, string> = {}) =>
    run('bash', [join(dir, 'deploy.sh'), ...args], {
      env: baseEnv({ PATH: `${bin}:${process.env.PATH}`, ...env }),
    })
  const calls = () => readFileSync(join(dir, 'calls'), 'utf8')

  it('self-host: pulls, migrates once, then starts the services named in SCM_SERVICES', async () => {
    const r = await deploy(['sha-1'])
    expect(r.code, r.stderr).toBe(0)
    const c = calls()
    expect(c).toContain('docker compose --profile ops pull db api worker web cloudflared migrate')
    const migrate = c.indexOf('docker compose --profile ops run --rm migrate')
    const up = c.indexOf('docker compose up -d --remove-orphans db api worker web cloudflared')
    expect(migrate).toBeGreaterThan(0)
    expect(up).toBeGreaterThan(migrate)
    expect(c).toContain('ps --format {{.Health}} web')
    expect(readFileSync(join(dir, '.deploy/history'), 'utf8')).toBe('sha-1\n')
  })

  it('VPS default: api, worker and caddy, which needs API_DOMAIN and ACME_EMAIL', async () => {
    writeFileSync(join(dir, '.env'), '')
    writeFileSync(join(dir, 'Caddyfile'), '')
    expect((await deploy(['sha-1'])).code).toBe(2)
    writeFileSync(
      join(dir, '.env'),
      'API_DOMAIN=api.example.invalid\nACME_EMAIL=a@example.invalid\n',
    )
    const r = await deploy(['sha-1'])
    expect(r.code, r.stderr).toBe(0)
    expect(calls()).toContain('up -d --remove-orphans api worker caddy')
  })

  it('exit 2 on missing configuration: an env file, the tunnel token, an unknown service', async () => {
    rmSync(join(dir, 'web.env'))
    expect((await deploy(['sha-1'])).code).toBe(2)
    writeFileSync(join(dir, 'web.env'), '')
    writeFileSync(join(dir, 'tunnel.env'), 'TUNNEL_TOKEN=\n')
    expect((await deploy(['sha-1'])).code).toBe(2)
    expect((await deploy(['sha-1'], { SCM_SERVICES: 'api worker nginx' })).code).toBe(2)
    expect((await deploy(['sha-1'], { SCM_SERVICES: 'api web' })).code).toBe(2)
    expect(existsSync(join(dir, 'calls'))).toBe(false)
  })

  it('exit 3 when the pull fails, before any migration', async () => {
    const r = await deploy(['sha-1'], { PULL_RC: '1' })
    expect(r.code).toBe(3)
    expect(calls()).not.toContain('run --rm migrate')
  })

  it('exit 4 while another deploy holds the lock', async () => {
    mkdirSync(join(dir, '.deploy'))
    const holder = spawn('flock', [join(dir, '.deploy/deploy.lock'), 'sleep', '3'])
    await new Promise((r) => setTimeout(r, 300))
    const r = await deploy(['sha-1'])
    holder.kill()
    expect(r.code).toBe(4)
  })
})
