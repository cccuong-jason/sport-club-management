import type { z } from 'zod'
import {
  canonical,
  deepEqual,
  deepMerge,
  diffLeaves,
  diffOverrides,
  isPlainObject,
  jsonProblem,
  type ConfigChange,
  type JsonObject,
} from './json'

/*
 * The config registry (ADR 0044). A module is an id, a Zod schema over its JSON form, the
 * defaults from code and the consumers that read it live. The store keeps only override
 * documents; everything here is pure.
 */

const MODULE_ID = /^[a-z][a-z0-9_]{1,40}$/

export type ConfigModuleDefinition<T = unknown, R = T> = {
  id: string
  /** Validates the JSON form (the effective document). Strict: unknown keys are errors. */
  schema: z.ZodType<T>
  /** The JSON form of the code's defaults. Must pass the schema. */
  defaults: T
  /** JSON form to what the code uses (e.g. `null` distance bound to Infinity). */
  toRuntime?: (value: T) => R
  /** Jobs or code paths that read this module live through a config reader. Empty: none yet. */
  liveConsumers: readonly string[]
  /** Environment variables that override parts of it (they win over the store). */
  envOverrides?: readonly string[]
}

/** A field error, rendered from a message key with params (never Zod's English text). */
export type ConfigIssue = {
  /** Dotted path of the field (`venue.weights.trust`); '' for the whole document. */
  path: string
  code: ConfigIssueCode
  params: Record<string, string | number>
}

export const CONFIG_ISSUE_CODES = [
  'invalid_type',
  'too_small',
  'too_big',
  'invalid_format',
  'invalid_value',
  'unrecognized_keys',
  'not_multiple_of',
  'custom',
  'not_json',
] as const
export type ConfigIssueCode = (typeof CONFIG_ISSUE_CODES)[number]

export class ConfigRegistryError extends Error {
  constructor(
    readonly code: 'invalid_module_id' | 'duplicate_module' | 'invalid_defaults',
    readonly moduleId: string,
  ) {
    super(`${code}: ${moduleId}`)
    this.name = 'ConfigRegistryError'
  }
}

export type ConfigRegistry = {
  modules: readonly ConfigModuleDefinition[]
  get(id: string): ConfigModuleDefinition | undefined
}

/** Checks ids and that every module's defaults pass its own schema unchanged. */
export function createConfigRegistry(defs: readonly ConfigModuleDefinition[]): ConfigRegistry {
  const byId = new Map<string, ConfigModuleDefinition>()
  for (const d of defs) {
    if (!MODULE_ID.test(d.id)) throw new ConfigRegistryError('invalid_module_id', d.id)
    if (byId.has(d.id)) throw new ConfigRegistryError('duplicate_module', d.id)
    const parsed = d.schema.safeParse(d.defaults)
    if (
      !parsed.success ||
      jsonProblem(d.defaults) ||
      !deepEqual(canonical(parsed.data), canonical(d.defaults))
    ) {
      throw new ConfigRegistryError('invalid_defaults', d.id)
    }
    byId.set(d.id, d)
  }
  const modules = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
  return { modules, get: (id) => byId.get(id) }
}

const scalar = (v: unknown): string | number =>
  typeof v === 'number' || typeof v === 'string' ? v : String(v)

/** Zod issues as path + code + params; the portal renders them from message keys. */
export function toConfigIssues(error: z.ZodError): ConfigIssue[] {
  const out: ConfigIssue[] = []
  for (const i of error.issues) {
    const path = i.path.map(String).join('.')
    const raw = i as unknown as Record<string, unknown>
    const params: Record<string, string | number> = {}
    let code: ConfigIssueCode
    switch (i.code) {
      case 'invalid_type':
        code = 'invalid_type'
        params.expected = scalar(raw.expected)
        break
      case 'too_small':
        code = 'too_small'
        params.minimum = scalar(raw.minimum)
        params.inclusive = raw.inclusive === false ? 0 : 1
        break
      case 'too_big':
        code = 'too_big'
        params.maximum = scalar(raw.maximum)
        params.inclusive = raw.inclusive === false ? 0 : 1
        break
      case 'invalid_format':
        code = 'invalid_format'
        params.format = scalar(raw.format)
        break
      case 'invalid_value':
        code = 'invalid_value'
        params.values = Array.isArray(raw.values) ? raw.values.map(scalar).join(', ') : ''
        break
      case 'unrecognized_keys':
        code = 'unrecognized_keys'
        params.keys = Array.isArray(raw.keys) ? raw.keys.map(scalar).join(', ') : ''
        break
      case 'not_multiple_of':
        code = 'not_multiple_of'
        params.divisor = scalar(raw.divisor)
        break
      case 'invalid_key':
        code = 'unrecognized_keys'
        params.keys = String(i.path.at(-1) ?? '')
        out.push({ path: i.path.slice(0, -1).map(String).join('.'), code, params })
        continue
      default:
        code = 'custom'
        params.rule =
          typeof raw.params === 'object' && raw.params && 'rule' in raw.params
            ? scalar((raw.params as { rule: unknown }).rule)
            : 'custom'
    }
    out.push({ path, code, params })
  }
  // One issue per path and code, in path order: stable for tests and for the screen.
  const seen = new Set<string>()
  return out
    .filter((x) => {
      const k = `${x.path}|${x.code}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => (a.path === b.path ? a.code.localeCompare(b.code) : a.path < b.path ? -1 : 1))
}

export type Validated<T> = { ok: true; value: T } | { ok: false; issues: ConfigIssue[] }

/** A full document checked against a module: JSON-only, then the schema. */
export function validateDocument<T>(
  def: ConfigModuleDefinition<T, unknown>,
  doc: unknown,
): Validated<T> {
  const problem = jsonProblem(doc)
  if (problem) {
    return {
      ok: false,
      issues: [{ path: problem.path, code: 'not_json', params: { reason: problem.reason } }],
    }
  }
  if (!isPlainObject(doc)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'invalid_type', params: { expected: 'object' } }],
    }
  }
  const parsed = def.schema.safeParse(doc)
  if (!parsed.success) return { ok: false, issues: toConfigIssues(parsed.error) }
  // Non-strict object schemas drop unknown keys silently; a typo must not publish as a no-op.
  const dropped = droppedKeys(doc, parsed.data)
  if (dropped.length > 0) return { ok: false, issues: dropped }
  return { ok: true, value: canonical(parsed.data) }
}

/** Keys of `input` objects the parse left out, as `unrecognized_keys` per object. */
function droppedKeys(input: unknown, output: unknown, path: string[] = []): ConfigIssue[] {
  if (Array.isArray(input) && Array.isArray(output)) {
    return input.flatMap((v, i) => droppedKeys(v, output[i], [...path, String(i)]))
  }
  if (!isPlainObject(input) || !isPlainObject(output)) return []
  const missing = Object.keys(input).filter((k) => !(k in output))
  const here: ConfigIssue[] =
    missing.length > 0
      ? [{ path: path.join('.'), code: 'unrecognized_keys', params: { keys: missing.join(', ') } }]
      : []
  return [
    ...here,
    ...Object.keys(input)
      .filter((k) => k in output)
      .flatMap((k) => droppedKeys(input[k], output[k], [...path, k])),
  ]
}

/** The effective JSON document: defaults with the overrides merged in, then validated. */
export function effectiveDocument<T>(
  def: ConfigModuleDefinition<T, unknown>,
  overrides: JsonObject | null,
): Validated<T> {
  return validateDocument(def, deepMerge(def.defaults, overrides ?? {}))
}

/** What a publish of `doc` would store and change, without storing it. */
export function planPublish<T>(
  def: ConfigModuleDefinition<T, unknown>,
  current: T,
  doc: unknown,
):
  | { ok: true; overrides: JsonObject; effective: T; changes: ConfigChange[] }
  | { ok: false; issues: ConfigIssue[] } {
  const v = validateDocument(def, doc)
  if (!v.ok) return v
  const overrides = diffOverrides(def.defaults, v.value)
  // Keys of the defaults cannot be deleted: the stored value is what the merge gives back.
  const merged = effectiveDocument(def, overrides)
  if (!merged.ok) return merged
  return {
    ok: true,
    overrides,
    effective: merged.value,
    changes: diffLeaves(current, merged.value),
  }
}

/** The value the code uses. */
export function runtimeValue<T, R>(def: ConfigModuleDefinition<T, R>, value: T): R {
  return def.toRuntime ? def.toRuntime(value) : (value as unknown as R)
}
