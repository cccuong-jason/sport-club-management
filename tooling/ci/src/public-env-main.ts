import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseTemplate } from './env-docs'
import { ENV_TEMPLATES } from './env-docs-config'
import { DOTENV_FILES, publicBuildEnv, serverNamesIn } from './public-env'

/*
 * pnpm --filter @scm/ci public-env-build
 * Builds apps/web (next build, no Turbo cache) with only the NEXT_PUBLIC_* names of
 * deploy/vercel.env.example. Fails when an env file would leak other values into the build.
 */

const root = resolve(import.meta.dirname, '../../..')
const present = DOTENV_FILES.filter((f) => existsSync(join(root, f)))
if (present.length) {
  process.stderr.write(
    `public_env_build_needs_clean_checkout: ${present.join(', ')} would be loaded by next build\n`,
  )
  process.exit(1)
}

const template = parseTemplate(
  readFileSync(join(root, ENV_TEMPLATES.web), 'utf8'),
  ENV_TEMPLATES.web,
)
const { env, publicNames } = publicBuildEnv(
  process.env,
  template.entries.map((e) => e.name),
)
const leaked = serverNamesIn(env)
if (leaked.length) {
  process.stderr.write(`public_env_build_leak: ${leaked.join(', ')}\n`)
  process.exit(1)
}
process.stdout.write(
  `${JSON.stringify({ event: 'public_env_build', publicNames, set: publicNames.filter((n) => env[n]) })}\n`,
)

const r = spawnSync('pnpm', ['--filter', '@scm/web', 'build'], {
  cwd: root,
  env,
  stdio: 'inherit',
})
process.exit(r.status ?? 1)
