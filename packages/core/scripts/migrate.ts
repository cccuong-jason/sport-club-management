import { runMigrations } from '../src/db/migrate'

const url = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL (or DATABASE_MIGRATION_URL) is not set')
  process.exit(1)
}
await runMigrations(url)
console.log('migrations applied')
