import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkLicences, formatLicenceFindings, LicencePolicy, type LockEntry } from './licences'

/*
 * pnpm --filter @scm/ci licences [dir]
 * Checks the npm-installed tree in <dir> (default tooling/lighthouse) against <dir>/licences.json.
 * Run after `npm ci` in that directory. Exit 1 on any finding.
 */

const repoRoot = resolve(import.meta.dirname, '../../..')
const dir = resolve(repoRoot, process.argv[2] ?? 'tooling/lighthouse')

const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')) as {
  packages?: Record<string, LockEntry>
}
if (!lock.packages) {
  process.stderr.write('lockfile_unsupported: expected an npm lockfile v2 or v3\n')
  process.exit(1)
}
const policy = LicencePolicy.parse(JSON.parse(readFileSync(join(dir, 'licences.json'), 'utf8')))

const report = checkLicences(
  lock.packages,
  (path) => {
    try {
      return JSON.parse(readFileSync(join(dir, path, 'package.json'), 'utf8')) as unknown
    } catch {
      return null
    }
  },
  policy,
)

process.stdout.write(
  `${JSON.stringify({
    dir: dir.slice(repoRoot.length + 1),
    checked: report.checked,
    skippedOptional: report.skippedOptional,
    byLicence: report.byLicence,
    exceptionsUsed: report.exceptionsUsed,
  })}\n`,
)
for (const line of formatLicenceFindings(report.findings)) process.stderr.write(`${line}\n`)
process.exit(report.findings.length === 0 ? 0 : 1)
