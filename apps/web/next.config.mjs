import { fileURLToPath } from 'node:url'
import nextEnv from '@next/env'
import createNextIntlPlugin from 'next-intl/plugin'

const repoRoot = fileURLToPath(new URL('../..', import.meta.url))

// One env file for the whole monorepo: <repo>/.env.local (see .env.example).
nextEnv.loadEnvConfig(repoRoot)

const withNextIntl = createNextIntlPlugin()

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // Trace workspace packages into the standalone output.
  outputFileTracingRoot: repoRoot,
  transpilePackages: ['@scm/core', '@scm/contract'],
  // Loaded at runtime only for DATABASE_URL=pglite:… (e2e, demos); never bundled.
  serverExternalPackages: ['@electric-sql/pglite', 'postgres'],
  // Lint runs as its own `pnpm lint` step with the repo's flat config.
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    serverActions: {
      bodySizeLimit: '5mb',
    },
  },
}

export default withNextIntl(nextConfig)
