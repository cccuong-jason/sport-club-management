import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  checkEnvDocs,
  parseTemplate,
  scanComposeVariables,
  scanDotenvReads,
  scanEnvNames,
  SERVICES,
  type EnvDocsProblem,
  type Service,
  type TemplateEntry,
  type TemplateProblem,
} from './env-docs'
import {
  COMPOSE_FILES,
  COMPOSE_OWN_SETTINGS,
  DEPLOY_SCRIPTS,
  ENV_LIBRARY_READS,
  ENV_SCHEMA_FILES,
  ENV_SOURCES,
  ENV_TEMPLATES,
  NOT_DEPLOYED,
} from './env-docs-config'

/* Reads the repository for the env template check. */

const SOURCE = /\.(ts|tsx|mts|mjs|js)$/
const SKIP_DIR = new Set(['node_modules', 'test', 'tests', 'e2e', 'fixtures', '__tests__', 'dist'])
const SKIP_FILE = /\.(test|spec|int\.test)\.[a-z]+$|\.d\.ts$/

export function sourceFiles(root: string, entry: string): string[] {
  const abs = join(root, entry)
  if (statSync(abs).isFile()) return [abs]
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) {
        if (!SKIP_DIR.has(name)) walk(p)
      } else if (SOURCE.test(name) && !SKIP_FILE.test(name)) {
        out.push(p)
      }
    }
  }
  walk(abs)
  return out
}

function namesIn(root: string, entries: string[]): Set<string> {
  const out = new Set<string>()
  for (const entry of entries) {
    for (const file of sourceFiles(root, entry)) {
      const rel = relative(root, file)
      const names = scanEnvNames(readFileSync(file, 'utf8'), {
        schema: ENV_SCHEMA_FILES.includes(rel),
      })
      for (const n of names) out.add(n)
    }
  }
  return out
}

/** Compose-level names: the compose files' interpolations and the deploy scripts' .env reads. */
export function composeNames(root: string): Set<string> {
  const out = new Set<string>()
  for (const f of COMPOSE_FILES) {
    for (const n of scanComposeVariables(readFileSync(join(root, f), 'utf8'))) out.add(n)
  }
  for (const f of DEPLOY_SCRIPTS) {
    for (const n of scanDotenvReads(readFileSync(join(root, f), 'utf8'))) {
      if (!COMPOSE_OWN_SETTINGS.includes(n)) out.add(n)
    }
  }
  return out
}

export function loadAndCheckEnvDocs(root: string): {
  templateProblems: TemplateProblem[]
  problems: EnvDocsProblem[]
  counts: Record<Service | 'compose', number>
} {
  const templates = {} as Record<Service | 'compose', TemplateEntry[]>
  const templateProblems: TemplateProblem[] = []
  for (const [k, file] of Object.entries(ENV_TEMPLATES) as [Service | 'compose', string][]) {
    const parsed = parseTemplate(readFileSync(join(root, file), 'utf8'), file)
    templates[k] = parsed.entries
    templateProblems.push(...parsed.problems)
  }
  const used = Object.fromEntries(
    SERVICES.map((s) => [
      s,
      new Set([...namesIn(root, ENV_SOURCES[s]), ...Object.keys(ENV_LIBRARY_READS[s])]),
    ]),
  ) as Record<Service, Set<string>>
  const problems = checkEnvDocs({
    used,
    shared: namesIn(root, ENV_SOURCES.shared),
    compose: composeNames(root),
    templates,
    notDeployed: NOT_DEPLOYED,
  })
  const counts = Object.fromEntries(
    Object.entries(templates).map(([k, v]) => [k, v.length]),
  ) as Record<Service | 'compose', number>
  return { templateProblems, problems, counts }
}
