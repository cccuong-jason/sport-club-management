/*
 * Puts the vision library and its program beside its models in public/vision (ADR 0076), so that a card
 * picture is worked on with files of our own. Runs before `dev` and `build`; the copies are not
 * committed.
 */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const from = join(
  dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')),
  'wasm',
)
const to = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'vision')

// A newer version reports its use to Google: never by an update nobody looked at.
const loader = readFileSync(join(from, 'vision_wasm_internal.js'), 'utf8')
const bundle = readFileSync(join(from, '..', 'vision_bundle.mjs'), 'utf8')
if (/odml|\/v1\/log|x-goog-api/.test(loader + bundle))
  throw new Error('This version of @mediapipe/tasks-vision sends usage data. Keep 0.10.35.')

mkdirSync(to, { recursive: true })
copyFileSync(join(from, '..', 'vision_bundle.mjs'), join(to, 'tasks.js'))
copyFileSync(join(from, 'vision_wasm_internal.js'), join(to, 'vision.js'))
copyFileSync(join(from, 'vision_wasm_internal.wasm'), join(to, 'vision.wasm'))
