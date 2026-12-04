import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.int.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/domain/**',
        'src/security/**',
        'src/venue-truth/domain/**',
        'src/matches/domain/**',
        'src/discovery/domain/**',
        'src/venue-verification/domain/**',
        'src/notifications/domain/**',
        'src/notifications/channels/**',
        'src/sms/domain/**',
        'src/sms/providers/**',
        'src/sms/provider.ts',
        'src/sms/env.ts',
        'src/ops/domain/**',
        'src/inquiry-agent/domain/**',
        'src/inquiry-agent/messenger.ts',
      ],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
})
