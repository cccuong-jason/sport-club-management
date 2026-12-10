import { resolve } from 'node:path'
import { formatEnvDocsProblem } from './env-docs'
import { loadAndCheckEnvDocs } from './env-docs-load'

/* pnpm --filter @scm/ci env-docs: exit 1 when a template and the code disagree. */

const root = resolve(import.meta.dirname, '../../..')
const { templateProblems, problems, counts } = loadAndCheckEnvDocs(root)
process.stdout.write(`${JSON.stringify({ documented: counts })}\n`)
for (const p of [...templateProblems, ...problems]) {
  process.stderr.write(`${formatEnvDocsProblem(p)}\n`)
}
process.exit(templateProblems.length + problems.length === 0 ? 0 : 1)
