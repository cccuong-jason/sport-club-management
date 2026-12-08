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
        'src/crawl-coverage/domain/**',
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
        'src/db/portability/connection.ts',
        'src/db/portability/roles.ts',
        'src/db/portability/bootstrap.ts',
        'src/db/portability/cli.ts',
        'src/db/portability/startup.ts',
        'src/blobs/domain.ts',
        'src/blobs/store.ts',
        'src/blobs/env.ts',
        'src/crawl-retention/domain.ts',
      ],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
})
