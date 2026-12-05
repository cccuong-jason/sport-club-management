import { defineConfig } from 'vitest/config'

// Several tests boot more than one runtime, and each boot migrates a fresh PGlite database
// (20-30 s on CI runners as the migration list grows): allow three boots per test.
export default defineConfig({
  test: { include: ['test/**/*.int.test.ts'], testTimeout: 180_000, hookTimeout: 60_000 },
})
