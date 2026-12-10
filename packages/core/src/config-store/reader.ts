import type { Database } from '../db/client'
import type { JsonObject } from './domain/json'
import { loadLatestConfig } from './load'
import { effectiveDocument, runtimeValue, type ConfigRegistry } from './domain/registry'
import { CONFIG_REGISTRY, type ConfigModuleId, type ConfigRuntime } from './modules'
import { venueTruthConfigOf } from '../venue-truth/domain/config-schema'

/*
 * Live config for jobs and request handlers (ADR 0044). Each module's effective value is cached
 * for `ttlMs`; a reader picks up a newly published version within that time, without a restart.
 *
 * Failure rules: a database error keeps the last good value (or the defaults when there is none
 * yet) and reports `config_unavailable`; stored overrides that fail the schema give the defaults
 * and report `config_invalid`. A reader never throws because of the store.
 */

export type ConfigReadSource = 'store' | 'defaults' | 'stale'
export type ConfigReadProblem = 'config_invalid' | 'config_unavailable'

export type ConfigRead<T> = {
  value: T
  /** Version in force (0: the defaults). */
  version: number
  source: ConfigReadSource
  problem: ConfigReadProblem | null
}

export type ConfigReader = {
  get<K extends ConfigModuleId>(id: K): Promise<ConfigRuntime<K>>
  read<K extends ConfigModuleId>(id: K): Promise<ConfigRead<ConfigRuntime<K>>>
  /** Drops the cache (tests; a publish in this process). */
  invalidate(id?: ConfigModuleId): void
}

export type ConfigReaderOptions = {
  ttlMs?: number
  now?: () => number
  registry?: ConfigRegistry
  /** Told once per transition into a problem state (logs, metrics). */
  onProblem?: (id: string, problem: ConfigReadProblem) => void
  /** Loads a module's latest overrides; default: config_versions as scm_app. */
  load?: (id: string) => Promise<{ version: number; overrides: JsonObject } | null>
}

export const DEFAULT_CONFIG_TTL_MS = 30_000

type Entry = { read: ConfigRead<unknown>; at: number; good: boolean }

export function createConfigReader(
  db: Database | null,
  opts: ConfigReaderOptions = {},
): ConfigReader {
  const ttl = Math.max(0, opts.ttlMs ?? DEFAULT_CONFIG_TTL_MS)
  const now = opts.now ?? Date.now
  const registry = opts.registry ?? CONFIG_REGISTRY
  const load = opts.load ?? (db ? (id: string) => loadLatestConfig(db, id) : async () => null)
  const cache = new Map<string, Entry>()
  const inflight = new Map<string, Promise<ConfigRead<unknown>>>()
  const reported = new Map<string, ConfigReadProblem | null>()

  const report = (id: string, problem: ConfigReadProblem | null) => {
    if (reported.get(id) !== problem && problem) opts.onProblem?.(id, problem)
    reported.set(id, problem)
  }

  async function refresh(id: string): Promise<ConfigRead<unknown>> {
    const def = registry.get(id)
    if (!def) throw new Error(`unknown config module: ${id}`)
    const defaults: ConfigRead<unknown> = {
      value: runtimeValue(def, def.defaults),
      version: 0,
      source: 'defaults',
      problem: null,
    }
    let entry: Entry
    try {
      const latest = await load(id)
      if (!latest) {
        entry = { read: defaults, at: now(), good: true }
      } else {
        const eff = effectiveDocument(def, latest.overrides)
        entry = eff.ok
          ? {
              read: {
                value: runtimeValue(def, eff.value),
                version: latest.version,
                source: 'store',
                problem: null,
              },
              at: now(),
              good: true,
            }
          : { read: { ...defaults, problem: 'config_invalid' }, at: now(), good: true }
      }
    } catch {
      const last = cache.get(id)
      const read: ConfigRead<unknown> =
        last?.good && last.read.problem === null
          ? { ...last.read, source: 'stale', problem: 'config_unavailable' }
          : { ...defaults, problem: 'config_unavailable' }
      entry = { read, at: now(), good: false }
    }
    cache.set(id, entry)
    report(id, entry.read.problem)
    return entry.read
  }

  async function read(id: string): Promise<ConfigRead<unknown>> {
    const hit = cache.get(id)
    if (hit && now() - hit.at < ttl) return hit.read
    let p = inflight.get(id)
    if (!p) {
      p = refresh(id).finally(() => inflight.delete(id))
      inflight.set(id, p)
    }
    return p
  }

  return {
    read: read as ConfigReader['read'],
    async get(id) {
      return (await read(id)).value as never
    },
    invalidate(id) {
      if (id) cache.delete(id)
      else cache.clear()
    },
  }
}

/** A reader that always answers the defaults (no database: tests, CLIs). */
export const defaultsConfigReader = (registry?: ConfigRegistry) =>
  createConfigReader(null, { registry, ttlMs: Number.POSITIVE_INFINITY })

/** The venue truth config from its two modules (venue_truth, venue_closure), as stored now. */
export async function liveVenueTruthConfig(reader: Pick<ConfigReader, 'get'>) {
  return venueTruthConfigOf(await reader.get('venue_truth'), await reader.get('venue_closure'))
}
