import { z } from 'zod'

/*
 * Licence allowlist for dependency trees we install outside the pnpm workspace (Lighthouse CI,
 * ADR 0041). Every installed package's declared licence (an SPDX expression) must be allowed,
 * or be a reviewed exception for that package name and that exact licence string. Exceptions
 * that match nothing fail too, so the list never outlives the dependency it was written for.
 */

export const LicencePolicy = z.object({
  /** SPDX identifiers that are fine anywhere (case-sensitive, as SPDX writes them). */
  allow: z.array(z.string().min(1)).min(1),
  /** Package name -> the exact licence string reviewed, and why it is acceptable. */
  exceptions: z
    .record(z.string().min(1), z.object({ license: z.string().min(1), reason: z.string().min(1) }))
    .default({}),
})
export type LicencePolicy = z.infer<typeof LicencePolicy>

type Token = { kind: 'open' | 'close' | 'and' | 'or' | 'with' | 'id'; value: string }

export class SpdxParseError extends Error {
  constructor(readonly expression: string) {
    super(`spdx_unparseable: ${expression}`)
    this.name = 'SpdxParseError'
  }
}

function tokenize(expression: string): Token[] {
  const out: Token[] = []
  const re = /\s*(\(|\)|[A-Za-z0-9.\-+:]+)\s*/y
  let i = 0
  while (i < expression.length) {
    re.lastIndex = i
    const m = re.exec(expression)
    if (!m) throw new SpdxParseError(expression)
    i = re.lastIndex
    const v = m[1]
    if (v === '(') out.push({ kind: 'open', value: v })
    else if (v === ')') out.push({ kind: 'close', value: v })
    else if (v === 'AND' || v === 'and') out.push({ kind: 'and', value: v })
    else if (v === 'OR' || v === 'or') out.push({ kind: 'or', value: v })
    else if (v === 'WITH' || v === 'with') out.push({ kind: 'with', value: v })
    else out.push({ kind: 'id', value: v })
  }
  return out
}

export type SpdxNode =
  | { op: 'id'; id: string; exception?: string }
  | { op: 'and' | 'or'; left: SpdxNode; right: SpdxNode }

/** Parses an SPDX licence expression (OR binds looser than AND; WITH attaches an exception). */
export function parseSpdx(expression: string): SpdxNode {
  const tokens = tokenize(expression)
  let pos = 0
  const peek = () => tokens[pos]
  const fail = (): never => {
    throw new SpdxParseError(expression)
  }

  const primary = (): SpdxNode => {
    const t = peek()
    if (!t) return fail()
    if (t.kind === 'open') {
      pos++
      const inner = orExpr()
      if (peek()?.kind !== 'close') fail()
      pos++
      return inner
    }
    if (t.kind !== 'id') return fail()
    pos++
    const node: SpdxNode = { op: 'id', id: t.value.replace(/\+$/, '') }
    if (peek()?.kind === 'with') {
      pos++
      const ex = peek()
      if (ex?.kind !== 'id') fail()
      pos++
      node.exception = ex.value
    }
    return node
  }
  const andExpr = (): SpdxNode => {
    let left = primary()
    while (peek()?.kind === 'and') {
      pos++
      left = { op: 'and', left, right: primary() }
    }
    return left
  }
  const orExpr = (): SpdxNode => {
    let left = andExpr()
    while (peek()?.kind === 'or') {
      pos++
      left = { op: 'or', left, right: andExpr() }
    }
    return left
  }

  const tree = orExpr()
  if (pos !== tokens.length) fail()
  return tree
}

/** Whether a licence expression is satisfied by the allowed identifiers. */
export function spdxAllowed(expression: string, allow: ReadonlySet<string>): boolean {
  let tree: SpdxNode
  try {
    tree = parseSpdx(expression)
  } catch (e) {
    if (e instanceof SpdxParseError) return false
    throw e
  }
  const ok = (n: SpdxNode): boolean => {
    if (n.op === 'id') return allow.has(n.id)
    return n.op === 'and' ? ok(n.left) && ok(n.right) : ok(n.left) || ok(n.right)
  }
  return ok(tree)
}

/** The licence a package.json declares, in its modern or one of its legacy shapes. */
export function declaredLicence(manifest: unknown): string | null {
  if (!manifest || typeof manifest !== 'object') return null
  const m = manifest as Record<string, unknown>
  const typeOf = (v: unknown): string | null => {
    if (typeof v === 'string' && v.trim()) return v.trim()
    if (v && typeof v === 'object') {
      const t = (v as Record<string, unknown>).type
      if (typeof t === 'string' && t.trim()) return t.trim()
    }
    return null
  }
  const single = typeOf(m.license)
  if (single) return single
  if (Array.isArray(m.licenses)) {
    const all = m.licenses.map(typeOf).filter((x): x is string => x !== null)
    if (all.length === 1) return all[0]
    // A legacy array lists alternatives the user may pick from.
    if (all.length > 1) return `(${all.join(' OR ')})`
  }
  return null
}

/** The package name of a lockfile path such as node_modules/a/node_modules/@s/b. */
export function packageNameOf(lockPath: string): string {
  const i = lockPath.lastIndexOf('node_modules/')
  return i < 0 ? lockPath : lockPath.slice(i + 'node_modules/'.length)
}

export type LockEntry = { version?: string; optional?: boolean; link?: boolean }

export type LicenceFinding = {
  problem: 'not_allowed' | 'missing_licence' | 'not_installed' | 'unused_exception'
  name: string
  version: string | null
  license: string | null
  path: string | null
}

export type LicenceReport = {
  checked: number
  skippedOptional: number
  byLicence: Record<string, number>
  exceptionsUsed: string[]
  findings: LicenceFinding[]
}

/**
 * Checks every package of an npm lockfile (v2/v3 `packages` map). `read(path)` returns the
 * installed package.json or null when the path is not on disk. Optional packages that are
 * not installed (other platforms' binaries) are skipped; required ones must be present.
 */
export function checkLicences(
  packages: Record<string, LockEntry>,
  read: (path: string) => unknown,
  policy: LicencePolicy,
): LicenceReport {
  const allow = new Set(policy.allow)
  const used = new Set<string>()
  const findings: LicenceFinding[] = []
  const byLicence: Record<string, number> = {}
  let checked = 0
  let skippedOptional = 0

  for (const path of Object.keys(packages).sort()) {
    const entry = packages[path]
    if (path === '' || entry.link) continue
    const name = packageNameOf(path)
    const manifest = read(path)
    if (manifest === null || manifest === undefined) {
      if (entry.optional) {
        skippedOptional++
        continue
      }
      findings.push({
        problem: 'not_installed',
        name,
        version: entry.version ?? null,
        license: null,
        path,
      })
      continue
    }
    checked++
    const license = declaredLicence(manifest)
    const version = entry.version ?? null
    byLicence[license ?? '(none)'] = (byLicence[license ?? '(none)'] ?? 0) + 1
    const exception = policy.exceptions[name]
    if (exception && license === exception.license) {
      used.add(name)
      continue
    }
    if (license === null) {
      findings.push({ problem: 'missing_licence', name, version, license, path })
    } else if (!spdxAllowed(license, allow)) {
      findings.push({ problem: 'not_allowed', name, version, license, path })
    }
  }

  for (const name of Object.keys(policy.exceptions).sort()) {
    if (!used.has(name)) {
      findings.push({
        problem: 'unused_exception',
        name,
        version: null,
        license: policy.exceptions[name].license,
        path: null,
      })
    }
  }

  return { checked, skippedOptional, byLicence, exceptionsUsed: [...used].sort(), findings }
}

/** One line per finding, for the CI log. */
export function formatLicenceFindings(findings: LicenceFinding[]): string[] {
  return findings.map((f) => {
    const what = f.version ? `${f.name}@${f.version}` : f.name
    switch (f.problem) {
      case 'not_allowed':
        return `licence_not_allowed: ${what} declares ${JSON.stringify(f.license)}`
      case 'missing_licence':
        return `licence_missing: ${what} declares no licence`
      case 'not_installed':
        return `package_not_installed: ${what} (${f.path}); run npm ci first`
      case 'unused_exception':
        return `exception_unused: ${what} (${JSON.stringify(f.license)}) matches no installed package; remove it`
    }
  })
}
