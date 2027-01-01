import type { Service } from './env-docs'

/* Where each service's code and template live, for the env template check (ADR 0042). */

export const ENV_TEMPLATES: Record<Service | 'compose', string> = {
  api: 'deploy/api.env.example',
  worker: 'deploy/worker.env.example',
  web: 'deploy/vercel.env.example',
  compose: 'deploy/compose.env.example',
}

/** Directories or files whose sources each service runs. Tests and fixtures are skipped. */
export const ENV_SOURCES: Record<Service | 'shared', string[]> = {
  api: ['apps/api/src'],
  worker: ['apps/worker/src'],
  web: ['apps/web/src', 'apps/web/next.config.mjs'],
  shared: [
    'packages/core/src',
    'packages/crawler/src',
    // Run inside the worker image at deploy time (migrate, db-check, db-bootstrap).
    'packages/core/scripts/migrate.ts',
    'packages/core/scripts/db-check.ts',
    'packages/core/scripts/db-bootstrap.ts',
    'packages/core/scripts/staff.ts',
    'packages/core/scripts/external-games.ts',
  ],
}

/** Read by a library rather than our code (so the scan cannot see them), per service. */
export const ENV_LIBRARY_READS: Record<Service, Record<string, string>> = {
  api: {},
  worker: {},
  web: {
    NEXT_PUBLIC_CLERK_SIGN_IN_URL: '@clerk/nextjs',
    NEXT_PUBLIC_CLERK_SIGN_UP_URL: '@clerk/nextjs',
  },
}

/** Files that declare an env schema with one key per variable. */
export const ENV_SCHEMA_FILES = ['apps/worker/src/env.ts']

/** Compose files whose interpolations the compose template documents (ADR 0042, 0049). */
export const COMPOSE_FILES = ['deploy/compose.yml', 'deploy/selfhost/compose.yml']

/** Scripts that read settings from the deploy directory's .env (`$(dotenv_get NAME)`). */
/**
 * docker compose's own settings, which the installer writes into `.env` itself. Never in a
 * template: an empty `COMPOSE_FILE=` line breaks compose (deploy/compose.env.example says so).
 */
export const COMPOSE_OWN_SETTINGS: readonly string[] = ['COMPOSE_FILE', 'COMPOSE_PROJECT_NAME']

export const DEPLOY_SCRIPTS = [
  'deploy/deploy.sh',
  'deploy/selfhost/pull-deploy.sh',
  'deploy/selfhost/backup.sh',
  'deploy/selfhost/install.sh',
]

/** Read by code, never set on a deployed service. Each needs a reason. */
export const NOT_DEPLOYED: Record<string, string> = {
  NODE_ENV: 'Set by the images (production) and by Next itself; never configured by hand.',
  SCM_TEST_AUTH: 'Test-only sign-in for e2e and Lighthouse; ignored when Clerk keys are set.',
  SCM_TEST_AUTH_SECRET: 'Test-only sign-in secret for e2e and Lighthouse.',
  LOCAL_UPLOADS_DIR: 'Local disk uploads for e2e and dev; production uses R2.',
  PG_DUMP: 'Operator tool path for db:export (docs/engineering/deployment.md, section 5).',
  COMPONENT_GALLERY: 'Dev and test only: serves the match-card gallery (/gallery/match-cards).',
  PG_RESTORE: 'Operator tool path for db:import (docs/engineering/deployment.md, section 5).',
}
