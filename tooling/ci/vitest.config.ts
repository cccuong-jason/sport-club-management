import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Thin process wrappers (argv, files, exit codes); their logic lives in the tested modules.
      exclude: ['src/**/*-main.ts', 'src/lighthouse/main.ts'],
      thresholds: { lines: 95, functions: 95, branches: 90, statements: 95 },
    },
  },
})
