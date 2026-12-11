import fc from 'fast-check'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  checkEnvDocs,
  formatEnvDocsProblem,
  parseTemplate,
  scanComposeVariables,
  scanDotenvReads,
  scanEnvNames,
  type EnvDocsInput,
  type EnvDocsProblem,
  type TemplateEntry,
  type TemplateProblem,
} from '../src/env-docs'
import { ENV_TEMPLATES, NOT_DEPLOYED } from '../src/env-docs-config'
import { composeNames, loadAndCheckEnvDocs, sourceFiles } from '../src/env-docs-load'

const root = fileURLToPath(new URL('../../..', import.meta.url))

describe('parseTemplate', () => {
  it('reads documented names and joins multi-line comments', () => {
    const r = parseTemplate(
      ['# Header for the file', '', '# First line', '# second line', 'A_ONE=', '# B', 'B='].join(
        '\n',
      ),
      'x.env',
    )
    expect(r.problems).toEqual([])
    expect(r.entries).toEqual([
      { name: 'A_ONE', line: 5, comment: 'First line second line' },
      { name: 'B', line: 7, comment: 'B' },
    ])
  })

  it('reports undocumented, valued, duplicate and malformed lines', () => {
    const r = parseTemplate(
      [
        '# doc',
        'A=',
        'B=',
        '',
        '# doc',
        'C=secret',
        '# doc',
        'A=',
        'lower=',
        'export D=',
        '#',
        'E=',
      ].join('\r\n'),
      't',
    )
    expect(r.problems).toEqual<TemplateProblem[]>([
      { code: 'not_documented', file: 't', line: 3, name: 'B' },
      { code: 'has_value', file: 't', line: 6, name: 'C' },
      { code: 'duplicate', file: 't', line: 8, name: 'A' },
      { code: 'malformed', file: 't', line: 9, name: null },
      { code: 'malformed', file: 't', line: 10, name: null },
      { code: 'not_documented', file: 't', line: 12, name: 'E' },
    ])
    expect(r.entries.map((e) => e.name)).toEqual(['A', 'B', 'C', 'A', 'E'])
  })

  it('never reports a value for any template written with empty values', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^[A-Z][A-Z0-9_]{0,12}$/), {
          minLength: 1,
          maxLength: 10,
        }),
        (names) => {
          const text = names.map((n) => `# ${n} docs\n${n}=`).join('\n\n')
          const r = parseTemplate(text, 'p')
          return r.problems.length === 0 && r.entries.map((e) => e.name).join() === names.join()
        },
      ),
    )
  })
})

describe('scanEnvNames', () => {
  it('finds every read pattern', () => {
    const src = `
      const a = process.env.DIRECT_ONE
      const b = process.env['BRACKET_ONE'] ?? process.env["BRACKET_TWO"]
      fn(env.PASSED_ENV, e.WORKER_E)
      const c = env['ENV_BRACKET']
      const { DEST_A, DEST_B: renamed, lower } = env
      const { DEST_C } = process.env
      const { DEST_D } = e
    `
    expect([...scanEnvNames(src)].sort()).toEqual([
      'BRACKET_ONE',
      'BRACKET_TWO',
      'DEST_A',
      'DEST_B',
      'DEST_C',
      'DEST_D',
      'DIRECT_ONE',
      'ENV_BRACKET',
      'PASSED_ENV',
      'WORKER_E',
    ])
  })

  it('ignores look-alikes', () => {
    const src = `
      z.NEVER; this.env.NOT_ME; foo.e.NOR_ME; type.E; process.env.lower
      const { A } = env.nested
      const { B } = someEnv
      $env.DOLLAR; my_env.UNDERSCORE
    `
    expect([...scanEnvNames(src)]).toEqual([])
  })

  it('reads schema keys only when asked', () => {
    const src = 'export const S = z.object({\n  SCHEMA_KEY: z.string(),\n  other: 1,\n})'
    expect([...scanEnvNames(src)]).toEqual([])
    expect([...scanEnvNames(src, { schema: true })]).toEqual(['SCHEMA_KEY'])
  })

  it('finds any generated process.env read', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Z][A-Z0-9_]{0,20}$/), (name) =>
        scanEnvNames(`x(process.env.${name});`).has(name),
      ),
    )
  })
})

describe('scanComposeVariables', () => {
  it('finds plain, defaulted and required interpolations', () => {
    expect(
      [
        ...scanComposeVariables(
          'image: ${REG:-x}-api:${TAG:?run deploy}\nenv: ${PLAIN}\nliteral: $NOT_BRACED ${lower}',
        ),
      ].sort(),
    ).toEqual(['PLAIN', 'REG', 'TAG'])
  })
})

describe('scanDotenvReads', () => {
  it('finds .env reads of the deploy scripts, not reads of other env files', () => {
    expect(
      [
        ...scanDotenvReads(
          'S="${SCM_SERVICES:-$(dotenv_get SCM_SERVICES)}"\n[ -n "$(dotenv_get API_DOMAIN)" ]\n' +
            '[ -z "$(dotenv_get TUNNEL_TOKEN tunnel.env)" ]\n$(dotenv_get lower)\n' +
            'I="$(dotenv_get INGRESS "$DIR/.env")"\nP="$(dotenv_get SCM_DB_APP_PASSWORD "$DIR/db.env")"',
        ),
      ].sort(),
    ).toEqual(['API_DOMAIN', 'INGRESS', 'SCM_SERVICES'])
  })
})

describe('checkEnvDocs', () => {
  const entry = (name: string): TemplateEntry => ({ name, line: 1, comment: 'doc' })
  const base = (): EnvDocsInput => ({
    used: {
      api: new Set(['API_ONLY', 'NODE_ENV']),
      worker: new Set(['WORKER_ONLY']),
      web: new Set(['WEB_ONLY']),
    },
    shared: new Set(['SHARED_ONE']),
    compose: new Set(['TAG']),
    templates: {
      api: [entry('API_ONLY'), entry('SHARED_ONE')],
      worker: [entry('WORKER_ONLY')],
      web: [entry('WEB_ONLY')],
      compose: [entry('TAG')],
    },
    notDeployed: { NODE_ENV: 'set by the image' },
  })

  it('accepts a consistent set', () => {
    expect(checkEnvDocs(base())).toEqual([])
  })

  it('reports every kind of mismatch', () => {
    const input = base()
    input.used.worker.add('NEW_WORKER_VAR')
    input.shared.add('NEW_SHARED_VAR')
    input.compose.add('NEW_COMPOSE_VAR')
    input.templates.web.push(entry('TYPO_VAR'))
    input.templates.compose.push(entry('OLD_COMPOSE_VAR'))
    input.notDeployed.GONE_VAR = 'nothing reads it'
    input.notDeployed.API_ONLY = 'conflicts with the template'
    expect(checkEnvDocs(input)).toEqual<EnvDocsProblem[]>([
      { code: 'undocumented', service: 'worker', name: 'NEW_WORKER_VAR' },
      { code: 'unused_entry', service: 'web', name: 'TYPO_VAR' },
      { code: 'undocumented', service: 'shared', name: 'NEW_SHARED_VAR' },
      { code: 'undocumented', service: 'compose', name: 'NEW_COMPOSE_VAR' },
      { code: 'unused_entry', service: 'compose', name: 'OLD_COMPOSE_VAR' },
      { code: 'not_deployed_but_documented', name: 'API_ONLY', service: 'api' },
      { code: 'stale_not_deployed', name: 'GONE_VAR' },
    ])
  })

  it('formats every problem as one actionable line', () => {
    const lines = [
      { code: 'undocumented', service: 'api', name: 'X' },
      { code: 'unused_entry', service: 'web', name: 'X' },
      { code: 'stale_not_deployed', name: 'X' },
      { code: 'not_deployed_but_documented', name: 'X', service: 'compose' },
      { code: 'not_documented', file: 'f', line: 2, name: 'X' },
      { code: 'has_value', file: 'f', line: 2, name: 'X' },
      { code: 'duplicate', file: 'f', line: 2, name: 'X' },
      { code: 'malformed', file: 'f', line: 2, name: null },
    ].map((p) => formatEnvDocsProblem(p as EnvDocsProblem | TemplateProblem))
    expect(lines).toEqual([
      'env_undocumented: X is read by api code; add it with a comment to its template under deploy/ (or to notDeployed with a reason)',
      'env_unused: X is in the web template but nothing reads it; remove it',
      'env_not_deployed_stale: X is listed as not deployed but nothing reads it',
      'env_conflict: X is listed as not deployed and in the compose template',
      'f:2: X needs a comment line above it',
      'f:2: X has a value; templates hold names only',
      'f:2: X appears twice',
      'f:2: expected "# comment", "NAME=" or a blank line',
    ])
  })
})

describe('sourceFiles', () => {
  it('walks sources and skips tests, fixtures, declarations and other files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'env-docs-'))
    for (const d of ['src/a', 'src/test', 'src/fixtures', 'src/node_modules/x']) {
      mkdirSync(join(dir, d), { recursive: true })
    }
    for (const f of [
      'src/a/one.ts',
      'src/a/two.tsx',
      'src/a/three.mjs',
      'src/a/one.test.ts',
      'src/a/types.d.ts',
      'src/a/readme.md',
      'src/test/x.ts',
      'src/fixtures/y.ts',
      'src/node_modules/x/z.ts',
      'single.ts',
    ]) {
      writeFileSync(join(dir, f), '')
    }
    expect(sourceFiles(dir, 'src').map((f) => relative(dir, f))).toEqual([
      'src/a/one.ts',
      'src/a/three.mjs',
      'src/a/two.tsx',
    ])
    expect(sourceFiles(dir, 'single.ts').map((f) => relative(dir, f))).toEqual(['single.ts'])
  })
})

describe('this repository', () => {
  it('documents every variable the deployed services read, and nothing else', () => {
    const r = loadAndCheckEnvDocs(root)
    expect([...r.templateProblems, ...r.problems].map(formatEnvDocsProblem)).toEqual([])
    expect(r.counts.worker).toBeGreaterThan(50)
    expect(r.counts.compose).toBeGreaterThanOrEqual(4)
  })

  it('counts the self-host overlay and the deploy scripts as compose names', () => {
    const names = composeNames(root)
    for (const n of ['SCM_SERVICES', 'SCM_GITHUB_REPO', 'API_DOMAIN', 'SCM_IMAGE_TAG']) {
      expect(names.has(n), n).toBe(true)
    }
    // An empty COMPOSE_FILE= line breaks docker compose, so no template may list it.
    expect(names.has('COMPOSE_FILE')).toBe(false)
    expect(readFileSync(join(root, 'deploy/compose.env.example'), 'utf8')).not.toMatch(
      /^COMPOSE_FILE=/m,
    )
  })

  it('gives every not-deployed name a reason', () => {
    for (const reason of Object.values(NOT_DEPLOYED)) expect(reason.length).toBeGreaterThan(10)
  })

  it('names four templates under deploy/', () => {
    expect(Object.values(ENV_TEMPLATES).every((f) => f.startsWith('deploy/'))).toBe(true)
  })
})
