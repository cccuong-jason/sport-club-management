/**
 * drizzle-kit only generates migrations for the schema files drizzle.config
 * lists: a schema file left out would silently never get its migration.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const root = join(__dirname, '..')

test('the drizzle.config schema list names every schema file', () => {
  const config = readFileSync(join(root, 'drizzle.config.ts'), 'utf8')
  const files = readdirSync(join(root, 'src', 'db')).filter(
    (f) => f.endsWith('.ts') && f.includes('schema'),
  )
  expect(files.length).toBeGreaterThan(5)
  for (const f of files) expect(config, f).toContain(`./src/db/${f}`)
})
