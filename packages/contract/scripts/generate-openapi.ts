import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { BRAND } from '../src/brand'
import { buildOpenApiDocument } from '../src/openapi'

const out = process.argv[2] ?? 'dist/openapi.json'
const doc = buildOpenApiDocument({ title: `${BRAND.name} API`, version: '0.1.0' })
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(doc, null, 2) + '\n')
console.log(`openapi: wrote ${Object.keys(doc.paths).length} paths to ${out}`)
