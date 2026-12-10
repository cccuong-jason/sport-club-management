import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  checkLicences,
  declaredLicence,
  formatLicenceFindings,
  LicencePolicy,
  packageNameOf,
  parseSpdx,
  SpdxParseError,
  spdxAllowed,
  type LicenceFinding,
} from '../src/licences'

const allow = new Set(['MIT', 'ISC', 'Apache-2.0', 'CC0-1.0'])

describe('parseSpdx', () => {
  it('parses a single identifier, dropping a trailing +', () => {
    expect(parseSpdx('MIT')).toEqual({ op: 'id', id: 'MIT' })
    expect(parseSpdx('GPL-2.0+')).toEqual({ op: 'id', id: 'GPL-2.0' })
  })

  it('binds AND tighter than OR', () => {
    expect(parseSpdx('MIT OR ISC AND GPL-3.0')).toEqual({
      op: 'or',
      left: { op: 'id', id: 'MIT' },
      right: { op: 'and', left: { op: 'id', id: 'ISC' }, right: { op: 'id', id: 'GPL-3.0' } },
    })
  })

  it('honours parentheses and lower-case operators', () => {
    expect(parseSpdx('(MIT or ISC) and Apache-2.0')).toEqual({
      op: 'and',
      left: { op: 'or', left: { op: 'id', id: 'MIT' }, right: { op: 'id', id: 'ISC' } },
      right: { op: 'id', id: 'Apache-2.0' },
    })
  })

  it('attaches a WITH exception to its identifier', () => {
    expect(parseSpdx('Apache-2.0 WITH LLVM-exception')).toEqual({
      op: 'id',
      id: 'Apache-2.0',
      exception: 'LLVM-exception',
    })
    expect(parseSpdx('GPL-2.0 with Classpath-exception-2.0').op).toBe('id')
  })

  it.each([
    '',
    '(',
    'MIT OR',
    'OR MIT',
    '(MIT',
    'MIT)',
    'MIT ISC',
    'MIT WITH',
    'MIT WITH (',
    'SEE LICENSE IN LICENSE.txt',
    'MIT/X11',
    'AND',
  ])('rejects %j', (expr) => {
    expect(() => parseSpdx(expr)).toThrow(SpdxParseError)
  })
})

describe('spdxAllowed', () => {
  it.each([
    ['MIT', true],
    ['GPL-3.0', false],
    ['(MIT OR GPL-3.0)', true],
    ['MIT AND GPL-3.0', false],
    ['MIT AND ISC', true],
    ['Apache-2.0 WITH LLVM-exception', true],
    ['(MIT OR CC0-1.0)', true],
    ['UNLICENSED', false],
    ['SEE LICENSE IN LICENSE', false],
    ['mit', false],
  ])('%s -> %s', (expr, ok) => {
    expect(spdxAllowed(expr, allow)).toBe(ok)
  })

  it('rethrows errors that are not parse errors', () => {
    const broken = {
      has: () => {
        throw new TypeError('boom')
      },
    } as unknown as Set<string>
    expect(() => spdxAllowed('MIT', broken)).toThrow(TypeError)
  })

  const ids = ['MIT', 'ISC', 'GPL-3.0', 'AGPL-3.0', 'Apache-2.0', 'SSPL-1.0']
  type Expr = { text: string; ok: boolean }
  const leaf = fc.constantFrom(...ids).map((id): Expr => ({ text: id, ok: allow.has(id) }))
  const expr: fc.Arbitrary<Expr> = fc.letrec<{ e: Expr }>((tie) => ({
    e: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      leaf,
      fc.tuple(tie('e'), tie('e')).map(([a, b]) => ({
        text: `(${a.text} OR ${b.text})`,
        ok: a.ok || b.ok,
      })),
      fc.tuple(tie('e'), tie('e')).map(([a, b]) => ({
        text: `(${a.text} AND ${b.text})`,
        ok: a.ok && b.ok,
      })),
    ),
  })).e

  it('agrees with boolean evaluation for any fully parenthesised expression', () => {
    fc.assert(fc.property(expr, (e) => spdxAllowed(e.text, allow) === e.ok))
  })

  it('is unchanged by redundant outer parentheses', () => {
    fc.assert(fc.property(expr, (e) => spdxAllowed(`(${e.text})`, allow) === e.ok))
  })
})

describe('declaredLicence', () => {
  it.each([
    [{ license: 'MIT' }, 'MIT'],
    [{ license: ' ISC ' }, 'ISC'],
    [{ license: { type: 'BSD-3-Clause' } }, 'BSD-3-Clause'],
    [{ licenses: [{ type: 'MIT' }] }, 'MIT'],
    [{ licenses: ['MIT', { type: 'Apache-2.0' }] }, '(MIT OR Apache-2.0)'],
    [{ licenses: [] }, null],
    [{ licenses: [{}] }, null],
    [{ license: '' }, null],
    [{ license: { type: '' } }, null],
    [{ license: 42 }, null],
    [{}, null],
    [null, null],
    ['MIT', null],
  ])('%j -> %j', (manifest, expected) => {
    expect(declaredLicence(manifest)).toBe(expected)
  })
})

describe('packageNameOf', () => {
  it.each([
    ['node_modules/a', 'a'],
    ['node_modules/@s/b', '@s/b'],
    ['node_modules/a/node_modules/@s/b', '@s/b'],
    ['packages/local', 'packages/local'],
  ])('%s -> %s', (path, name) => {
    expect(packageNameOf(path)).toBe(name)
  })
})

describe('checkLicences', () => {
  const policy = LicencePolicy.parse({
    allow: ['MIT', 'ISC'],
    exceptions: {
      special: { license: 'FSL-1.1-Apache-2.0', reason: 'reviewed' },
    },
  })

  it('passes an all-permissive tree and counts licences', () => {
    const r = checkLicences(
      {
        '': {},
        'node_modules/a': { version: '1.0.0' },
        'node_modules/b': { version: '2.0.0' },
        'node_modules/special': { version: '0.1.0' },
      },
      (p) =>
        p === 'node_modules/special'
          ? { license: 'FSL-1.1-Apache-2.0' }
          : { license: p.endsWith('a') ? 'MIT' : 'ISC' },
      policy,
    )
    expect(r.findings).toEqual([])
    expect(r.checked).toBe(3)
    expect(r.byLicence).toEqual({ MIT: 1, ISC: 1, 'FSL-1.1-Apache-2.0': 1 })
    expect(r.exceptionsUsed).toEqual(['special'])
  })

  it('reports every kind of problem, and skips links and optional packages not installed', () => {
    const manifests: Record<string, unknown> = {
      'node_modules/gpl': { license: 'GPL-3.0' },
      'node_modules/none': {},
      'node_modules/special': { license: 'BUSL-1.1' },
    }
    const r = checkLicences(
      {
        'node_modules/gpl': { version: '1.0.0' },
        'node_modules/none': {},
        'node_modules/special': { version: '3.0.0' },
        'node_modules/linked': { link: true },
        'node_modules/opt': { optional: true },
        'node_modules/required': { version: '9.9.9' },
      },
      (p) => manifests[p] ?? null,
      policy,
    )
    expect(r.skippedOptional).toBe(1)
    expect(r.findings).toEqual<LicenceFinding[]>([
      {
        problem: 'not_allowed',
        name: 'gpl',
        version: '1.0.0',
        license: 'GPL-3.0',
        path: 'node_modules/gpl',
      },
      {
        problem: 'missing_licence',
        name: 'none',
        version: null,
        license: null,
        path: 'node_modules/none',
      },
      {
        problem: 'not_installed',
        name: 'required',
        version: '9.9.9',
        license: null,
        path: 'node_modules/required',
      },
      {
        problem: 'not_allowed',
        name: 'special',
        version: '3.0.0',
        license: 'BUSL-1.1',
        path: 'node_modules/special',
      },
      {
        problem: 'unused_exception',
        name: 'special',
        version: null,
        license: 'FSL-1.1-Apache-2.0',
        path: null,
      },
    ])
    expect(r.byLicence['(none)']).toBe(1)
  })

  it('formats each finding as one line', () => {
    const lines = formatLicenceFindings([
      { problem: 'not_allowed', name: 'a', version: '1.0.0', license: 'GPL-3.0', path: 'p' },
      { problem: 'missing_licence', name: 'b', version: null, license: null, path: 'p' },
      { problem: 'not_installed', name: 'c', version: '1', license: null, path: 'node_modules/c' },
      { problem: 'unused_exception', name: 'd', version: null, license: 'X', path: null },
    ])
    expect(lines).toEqual([
      'licence_not_allowed: a@1.0.0 declares "GPL-3.0"',
      'licence_missing: b declares no licence',
      'package_not_installed: c@1 (node_modules/c); run npm ci first',
      'exception_unused: d ("X") matches no installed package; remove it',
    ])
  })

  it('rejects a policy without allowed licences or with an exception lacking a reason', () => {
    expect(LicencePolicy.safeParse({ allow: [] }).success).toBe(false)
    expect(
      LicencePolicy.safeParse({ allow: ['MIT'], exceptions: { x: { license: 'Y', reason: '' } } })
        .success,
    ).toBe(false)
  })
})

describe('tooling/lighthouse/licences.json', () => {
  it('is a valid policy whose exceptions all carry a reason', () => {
    const raw = JSON.parse(
      readFileSync(new URL('../../lighthouse/licences.json', import.meta.url), 'utf8'),
    ) as unknown
    const policy = LicencePolicy.parse(raw)
    expect(policy.allow).toContain('MIT')
    expect(policy.allow).not.toContain('GPL-3.0')
    expect(policy.allow).not.toContain('AGPL-3.0')
    for (const e of Object.values(policy.exceptions)) expect(e.reason.length).toBeGreaterThan(40)
  })
})
