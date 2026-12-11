/*
 * Every environment variable the deployed services read is documented in a template, and
 * every template entry is still read by something (ADR 0042). Templates hold names and
 * comments only, never values: real values live in the server's env files and in Vercel.
 *
 * The scan is textual: process.env.X, process.env['X'], env.X / e.X (the parsed env objects
 * the apps pass to core), destructuring from those, and the keys of declared env schemas.
 */

export type TemplateEntry = { name: string; line: number; comment: string }

export type TemplateProblem = {
  code: 'not_documented' | 'has_value' | 'duplicate' | 'malformed'
  file: string
  line: number
  name: string | null
}

const NAME = /^[A-Z][A-Z0-9_]*$/

/** Parses a template: `# comment` lines, then `NAME=` lines, each with its own comment. */
export function parseTemplate(
  text: string,
  file: string,
): { entries: TemplateEntry[]; problems: TemplateProblem[] } {
  const entries: TemplateEntry[] = []
  const problems: TemplateProblem[] = []
  const seen = new Set<string>()
  let comment: string[] = []
  const lines = text.split(/\r?\n/)
  for (const [i, raw] of lines.entries()) {
    const lineNo = i + 1
    const line = raw.trim()
    if (line === '') {
      comment = []
      continue
    }
    if (line.startsWith('#')) {
      comment.push(line.replace(/^#\s?/, ''))
      continue
    }
    const eq = line.indexOf('=')
    const name = eq > 0 ? line.slice(0, eq) : ''
    if (!NAME.test(name)) {
      problems.push({ code: 'malformed', file, line: lineNo, name: null })
      comment = []
      continue
    }
    if (seen.has(name)) problems.push({ code: 'duplicate', file, line: lineNo, name })
    seen.add(name)
    if (line.slice(eq + 1).trim() !== '') {
      problems.push({ code: 'has_value', file, line: lineNo, name })
    }
    const text = comment.join(' ').trim()
    if (text === '') problems.push({ code: 'not_documented', file, line: lineNo, name })
    entries.push({ name, line: lineNo, comment: text })
    comment = []
  }
  return { entries, problems }
}

const READS: RegExp[] = [
  /\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g,
  /\bprocess\.env\[\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\]/g,
  /(?<![\w$.])(?:env|e)\.([A-Z][A-Z0-9_]*)\b/g,
  /(?<![\w$.])env\[\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\]/g,
]
const DESTRUCTURE = /\{([^{}]*)\}\s*=\s*(?:process\.env|env|e)\b(?!\.)/g
const SCHEMA_KEY = /^\s+([A-Z][A-Z0-9_]*)\s*:/gm

/** Environment variable names a source file reads. */
export function scanEnvNames(source: string, opts: { schema?: boolean } = {}): Set<string> {
  const out = new Set<string>()
  for (const re of READS) {
    for (const m of source.matchAll(re)) out.add(m[1])
  }
  for (const m of source.matchAll(DESTRUCTURE)) {
    for (const part of m[1].split(',')) {
      const key = part.split(':')[0].trim()
      if (NAME.test(key)) out.add(key)
    }
  }
  if (opts.schema) {
    for (const m of source.matchAll(SCHEMA_KEY)) out.add(m[1])
  }
  return out
}

/** `${NAME}`, `${NAME:-x}`, `${NAME:?x}` interpolations in a compose file. */
export function scanComposeVariables(source: string): Set<string> {
  const out = new Set<string>()
  for (const m of source.matchAll(/\$\{([A-Z][A-Z0-9_]*)(?:[:?-][^}]*)?\}/g)) out.add(m[1])
  return out
}

/**
 * Names a deploy script reads from the deploy directory's `.env` with `$(dotenv_get NAME)`, or
 * the installer with `$(dotenv_get NAME "$DIR/.env")` (ADR 0049). Reads of other files
 * (`dotenv_get NAME tunnel.env`, `"$DIR/api.env"`) are not compose settings.
 */
export function scanDotenvReads(source: string): Set<string> {
  const out = new Set<string>()
  for (const m of source.matchAll(/\$\(dotenv_get ([A-Z][A-Z0-9_]*)(?: "\$DIR\/\.env")?\)/g)) {
    out.add(m[1])
  }
  return out
}

export const SERVICES = ['api', 'worker', 'web'] as const
export type Service = (typeof SERVICES)[number]

export type EnvDocsInput = {
  /** Names each service's own code reads. */
  used: Record<Service, Set<string>>
  /** Names shared packages (core, crawler) read; they reach a service through its env. */
  shared: Set<string>
  /** Names the compose files interpolate and the deploy scripts read from .env. */
  compose: Set<string>
  templates: Record<Service | 'compose', TemplateEntry[]>
  /** Read by code but never set on a deployed service (tests, local tools), with the reason. */
  notDeployed: Record<string, string>
}

export type EnvDocsProblem =
  | { code: 'undocumented'; service: Service | 'shared' | 'compose'; name: string }
  | { code: 'unused_entry'; service: Service | 'compose'; name: string }
  | { code: 'stale_not_deployed'; name: string }
  | { code: 'not_deployed_but_documented'; name: string; service: Service | 'compose' }

const sorted = (s: Iterable<string>) => [...s].sort()

export function checkEnvDocs(input: EnvDocsInput): EnvDocsProblem[] {
  const problems: EnvDocsProblem[] = []
  const documented = (k: Service | 'compose') => new Set(input.templates[k].map((e) => e.name))
  const skip = new Set(Object.keys(input.notDeployed))
  const anyTemplate = new Set(SERVICES.flatMap((s) => [...documented(s)]))

  for (const service of SERVICES) {
    const doc = documented(service)
    for (const name of sorted(input.used[service])) {
      if (!doc.has(name) && !skip.has(name)) problems.push({ code: 'undocumented', service, name })
    }
    for (const name of sorted(doc)) {
      if (!input.used[service].has(name) && !input.shared.has(name)) {
        problems.push({ code: 'unused_entry', service, name })
      }
    }
  }
  for (const name of sorted(input.shared)) {
    if (!anyTemplate.has(name) && !skip.has(name)) {
      problems.push({ code: 'undocumented', service: 'shared', name })
    }
  }
  const composeDoc = documented('compose')
  for (const name of sorted(input.compose)) {
    if (!composeDoc.has(name)) problems.push({ code: 'undocumented', service: 'compose', name })
  }
  for (const name of sorted(composeDoc)) {
    if (!input.compose.has(name)) problems.push({ code: 'unused_entry', service: 'compose', name })
  }

  const everywhere = new Set([
    ...SERVICES.flatMap((s) => [...input.used[s]]),
    ...input.shared,
    ...input.compose,
  ])
  for (const name of sorted(skip)) {
    if (!everywhere.has(name)) problems.push({ code: 'stale_not_deployed', name })
    for (const k of [...SERVICES, 'compose'] as const) {
      if (documented(k).has(name)) {
        problems.push({ code: 'not_deployed_but_documented', name, service: k })
      }
    }
  }
  return problems
}

export function formatEnvDocsProblem(p: EnvDocsProblem | TemplateProblem): string {
  switch (p.code) {
    case 'undocumented':
      return `env_undocumented: ${p.name} is read by ${p.service} code; add it with a comment to its template under deploy/ (or to notDeployed with a reason)`
    case 'unused_entry':
      return `env_unused: ${p.name} is in the ${p.service} template but nothing reads it; remove it`
    case 'stale_not_deployed':
      return `env_not_deployed_stale: ${p.name} is listed as not deployed but nothing reads it`
    case 'not_deployed_but_documented':
      return `env_conflict: ${p.name} is listed as not deployed and in the ${p.service} template`
    case 'not_documented':
      return `${p.file}:${p.line}: ${p.name} needs a comment line above it`
    case 'has_value':
      return `${p.file}:${p.line}: ${p.name} has a value; templates hold names only`
    case 'duplicate':
      return `${p.file}:${p.line}: ${p.name} appears twice`
    case 'malformed':
      return `${p.file}:${p.line}: expected "# comment", "NAME=" or a blank line`
  }
}
