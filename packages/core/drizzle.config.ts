import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  // One file per domain; add new schema files here.
  schema: [
    './src/db/schema.ts',
    './src/db/venue-schema.ts',
    './src/db/crawler-schema.ts',
    './src/db/schema-matches.ts',
    './src/db/schema-settlement.ts',
    './src/db/schema-discovery.ts',
    './src/db/venue-verification-schema.ts',
    './src/db/outbox-schema.ts',
    './src/db/notification-schema.ts',
    './src/db/sms-schema.ts',
    './src/db/schema-ops.ts',
    './src/db/inquiry-agent-schema.ts',
    './src/db/social-schema.ts',
    './src/db/storage-schema.ts',
    './src/db/crawl-registry-schema.ts',
    './src/db/crawl-coverage-schema.ts',
    './src/db/venue-resolution-schema.ts',
    './src/db/player-card-schema.ts',
    './src/db/venue-closure-schema.ts',
    './src/db/result-dispute-schema.ts',
    './src/db/phone-verification-schema.ts',
    './src/db/seo-schema.ts',
  ],
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://localhost:5432/scm' },
  strict: true,
  verbose: true,
})
