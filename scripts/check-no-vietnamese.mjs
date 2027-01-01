#!/usr/bin/env node
// Fails when a tracked file (or file name) outside the message catalogs contains Vietnamese.
// Owner rule: code, docs, tests and commit-facing text are English; Vietnamese lives only in
// apps/web/src/messages/*.json. See CLAUDE.md "Never".
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { VIETNAMESE_ALLOWED, VIETNAMESE_CHAR } from '../tooling/vietnamese.mjs'

const BINARY = /\.(png|jpe?g|gif|webp|ico|avif|mp4|woff2?|tflite|ttf|otf|pdf|zip|gz)$/i

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)

const problems = []
for (const file of files) {
  if (VIETNAMESE_ALLOWED.test(file)) continue
  if (VIETNAMESE_CHAR.test(file)) problems.push(`${file}: file name`)
  if (BINARY.test(file)) continue
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    continue // deleted in the working tree
  }
  text.split('\n').forEach((line, i) => {
    if (VIETNAMESE_CHAR.test(line)) problems.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`)
  })
}

if (problems.length > 0) {
  console.error(
    `Vietnamese text outside apps/web/src/messages/*.json (${problems.length}):\n` +
      problems.map((p) => `  ${p}`).join('\n') +
      '\nMove user-facing copy to messages (vi.json + en.json) and write code, comments and docs in English.',
  )
  process.exit(1)
}
console.log(`no-vietnamese: ${files.length} tracked files clean`)
