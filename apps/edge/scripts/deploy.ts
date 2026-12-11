// Deploys the two edge Workers (ADR 0050) with the owner's Cloudflare login (`wrangler login`
// or CLOUDFLARE_API_TOKEN). Never run by CI.
//
//   EDGE_WEB_VPC_SERVICE_ID=<id> EDGE_API_VPC_SERVICE_ID=<id> pnpm --filter @scm/edge run deploy [--dry-run]
//
// --dry-run bundles and checks without uploading.
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderConfig } from './config'

/** Pinned: the deploy is reproducible and wrangler is not a dependency of the workspace. */
const WRANGLER = 'wrangler@4.173.1'

const dir = fileURLToPath(new URL('..', import.meta.url))
const generated = 'wrangler.deploy.jsonc'
const extra = process.argv.slice(2).filter((a) => a === '--dry-run')

let config: string
try {
  config = renderConfig(readFileSync(`${dir}wrangler.jsonc`, 'utf8'), process.env)
} catch (e) {
  console.error(`edge deploy: ${(e as Error).message}`)
  process.exit(2)
}
writeFileSync(`${dir}${generated}`, config)
let status = 0
try {
  for (const env of ['web', 'api']) {
    const r = spawnSync(
      'npx',
      ['--yes', WRANGLER, 'deploy', '--config', generated, '--env', env, ...extra],
      { cwd: dir, stdio: 'inherit' },
    )
    if (r.status !== 0) {
      status = r.status ?? 1
      console.error(`edge deploy: wrangler deploy --env ${env} failed`)
      break
    }
  }
} finally {
  rmSync(`${dir}${generated}`, { force: true })
}
process.exit(status)
