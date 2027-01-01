import { defineConfig, devices } from '@playwright/test'

import { createECDH } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.E2E_PORT ?? 3100)
// localhost, not 127.0.0.1: Next builds absolute redirects with "localhost".
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`
const dataDir = fileURLToPath(new URL('../../.data/', import.meta.url))

/**
 * Self-contained server for e2e: a seeded PGlite database and test sign-in
 * (lib/server/test-auth.ts). Clerk must not be configured for this run.
 */
const vapid = createECDH('prime256v1')
vapid.generateKeys()
const serverEnv = {
  // New keys for every run: the switch for push is shown, and its pushes reach nobody.
  VAPID_PUBLIC_KEY: vapid.getPublicKey('base64url'),
  VAPID_PRIVATE_KEY: vapid.getPrivateKey('base64url').padStart(43, 'A'),
  VAPID_SUBJECT: 'mailto:e2e@example.com',
  DATABASE_URL: `pglite://${dataDir}e2e-db`,
  LOCAL_UPLOADS_DIR: `${dataDir}e2e-uploads`,
  SCM_TEST_AUTH: '1',
  SCM_TEST_AUTH_SECRET: 'e2e-only-secret-not-for-production',
  VOTE_ENC_KEY: 'e2e-vote-key',
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: '',
  CLERK_SECRET_KEY: '',
  // The ops portal's snapshot viewer reads documents from Postgres (seeded).
  CRAWL_BLOB_STORE: 'postgres',
  // The match-card gallery (dev and test only) is checked by axe.
  COMPONENT_GALLERY: 'true',
}

/**
 * E2E runs against a production build (`pnpm build` first). Two viewports
 * match the design targets: a 390px phone and a 1440px desktop.
 */
export default defineConfig({
  testDir: './e2e',
  // One embedded database behind one server: run serially.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    locale: 'vi-VN',
    // The location sheet (ADR 0062) opens once per browser; its own tests start without this.
    storageState: {
      cookies: [],
      origins: [{ origin: baseURL, localStorage: [{ name: 'scm-location-asked', value: '1' }] }],
    },
  },
  projects: [
    {
      name: 'mobile-390',
      use: {
        ...devices['iPhone 14'],
        viewport: { width: 390, height: 844 },
        browserName: 'chromium',
      },
    },
    {
      name: 'desktop-1440',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        // Reads cached by an earlier run would name games of that run's database.
        command: `rm -rf .next/cache/fetch-cache && pnpm exec tsx e2e/seed.ts && pnpm exec next start -p ${PORT} -H localhost`,
        env: serverEnv,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 60_000,
      },
})
