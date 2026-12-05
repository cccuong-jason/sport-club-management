import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    // Some tests migrate a fresh PGlite database inside the test (`isolated()`): 25-30 s on
    // CI runners with the current migration list, so 30 s is too tight.
    testTimeout: 90_000,
    hookTimeout: 60_000,
    env: { VOTE_ENC_KEY: 'integration-test-key' },
    // TEST_DATABASE_URL: run against a real Postgres (CI job integration-postgis, ADR 0034).
    globalSetup: ['test/helpers/real-pg-setup.ts'],
  },
})
