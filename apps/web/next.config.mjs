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
  transpilePackages: ['@scm/core', '@scm/contract', '@scm/card'],
  // Loaded at runtime only for DATABASE_URL=pglite:… (e2e, demos); never bundled.
  serverExternalPackages: ['@electric-sql/pglite', '@electric-sql/pglite-postgis', 'postgres'],
  // Lint runs as its own `pnpm lint` step with the repo's flat config.
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    serverActions: {
      bodySizeLimit: '5mb',
    },
  },
  // The renders are named by version (lib/sport-art.ts, components/landing/art.ts): a new one never
  // reuses a name.
  headers: async () =>
    ['/sport/:file*', '/landing/:file*'].map((source) => ({
      source,
      headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
    })),
  webpack(config, { isServer }) {
    // Every page renders translated text, so the next-intl client runtime (use-intl, its ICU
    // formatter and the navigation helpers) is one shared chunk loaded once with the root layout. Without this,
    // webpack splits the small navigation helpers off and copies them into every page chunk.
    const splitChunks = config.optimization?.splitChunks
    if (!isServer && splitChunks && splitChunks.cacheGroups) {
      splitChunks.cacheGroups.nextIntl = {
        test: /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:next-intl|use-intl|intl-messageformat|@formatjs[\\/][^\\/]+|icu-minify)[\\/]/,
        name: 'next-intl',
        chunks: 'all',
        priority: 50,
        enforce: true,
      }
      // The icons too: the frame of every page has them, so no page carries its own copy.
      splitChunks.cacheGroups.icons = {
        test: /[\\/]components[\\/]icons[\\/]/,
        name: 'icons',
        chunks: 'all',
        priority: 50,
        enforce: true,
      }
    }
    return config
  },
}

export default withNextIntl(nextConfig)
