import { and, desc, eq, sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'
import { configVersions } from '../db/ops-portal-schema'
import { isUniqueViolation } from '../matches/repository/tx'
import { actorName, hasRole, type OpsActor } from '../ops-portal/domain/actor'
import { OpsPortalError } from '../ops-portal/domain/errors'
import { audit, withOpsPortal } from '../ops-portal/repository/tx'
import { diffLeaves, isPlainObject, type ConfigChange, type JsonObject } from './domain/json'
import {
  effectiveDocument,
  planPublish,
  type ConfigIssue,
  type ConfigModuleDefinition,
  type ConfigRegistry,
} from './domain/registry'
import { CONFIG_REGISTRY } from './modules'

/*
 * The config store (ADR 0044): append-only versions per module, as scm_ops_portal. Every publish
 * and rollback names the version it started from and is audited in the same transaction.
 */

export type ConfigVersionRow = {
  id: string
  module: string
  version: number
  overrides: JsonObject
  kind: 'publish' | 'rollback'
  rollbackOf: number | null
  note: string
  createdBy: string
  createdAt: string
}

const toRow = (r: typeof configVersions.$inferSelect): ConfigVersionRow => ({
  id: r.id,
  module: r.module,
  version: r.version,
  overrides: (isPlainObject(r.overrides) ? r.overrides : {}) as JsonObject,
  kind: r.kind as ConfigVersionRow['kind'],
  rollbackOf: r.rollbackOf,
  note: r.note,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
})

export type ConfigModuleSummary = {
  id: string
  liveConsumers: string[]
  envOverrides: string[]
  version: number
  updatedAt: string | null
  updatedBy: string | null
  /** invalid: the stored overrides no longer pass the schema; readers use the defaults. */
  status: 'ok' | 'invalid'
}

export type ConfigHistoryEntry = Omit<ConfigVersionRow, 'module' | 'id'> & {
  id: string
  /** What this version changed in the effective value, against the one before it. */
  changes: ConfigChange[]
}

export type ConfigModuleDetail = ConfigModuleSummary & {
  defaults: unknown
  /** The effective document (the defaults when the stored overrides are invalid). */
  effective: unknown
  overrides: JsonObject
  issues: ConfigIssue[]
  history: ConfigHistoryEntry[]
}

function moduleOf(registry: ConfigRegistry, id: string): ConfigModuleDefinition {
  const def = registry.get(id)
  if (!def) throw new OpsPortalError('unknown_config_module')
  return def
}

async function latestRows(tx: Tx): Promise<Map<string, ConfigVersionRow>> {
  const rows = await tx.execute(
    sql`select distinct on (module) * from config_versions order by module, version desc`,
  )
  const out = new Map<string, ConfigVersionRow>()
  for (const r of rowsOf(rows)) {
    out.set(String(r.module), {
      id: String(r.id),
      module: String(r.module),
      version: Number(r.version),
      overrides: (isPlainObject(r.overrides) ? r.overrides : {}) as JsonObject,
      kind: r.kind as ConfigVersionRow['kind'],
      rollbackOf: r.rollback_of === null ? null : Number(r.rollback_of),
      note: String(r.note),
      createdBy: String(r.created_by),
      createdAt: new Date(r.created_at as string | Date).toISOString(),
    })
  }
  return out
}

/** Rows of a raw query from postgres.js (array) or PGlite ({ rows }). */
function rowsOf(r: unknown): Record<string, unknown>[] {
  if (Array.isArray(r)) return r as Record<string, unknown>[]
  return ((r as { rows?: Record<string, unknown>[] }).rows ?? []) as Record<string, unknown>[]
}

async function latestRow(tx: Tx, id: string): Promise<ConfigVersionRow | null> {
  const [r] = await tx
    .select()
    .from(configVersions)
    .where(eq(configVersions.module, id))
    .orderBy(desc(configVersions.version))
    .limit(1)
  return r ? toRow(r) : null
}

function summary(
  def: ConfigModuleDefinition,
  latest: ConfigVersionRow | null,
): ConfigModuleSummary {
  const eff = effectiveDocument(def, latest?.overrides ?? null)
  return {
    id: def.id,
    liveConsumers: [...def.liveConsumers],
    envOverrides: [...(def.envOverrides ?? [])],
    version: latest?.version ?? 0,
    updatedAt: latest?.createdAt ?? null,
    updatedBy: latest?.createdBy ?? null,
    status: eff.ok ? 'ok' : 'invalid',
  }
}

export async function listConfigModules(
  db: Database,
  registry: ConfigRegistry = CONFIG_REGISTRY,
): Promise<ConfigModuleSummary[]> {
  const latest = await withOpsPortal(db, latestRows)
  return registry.modules.map((def) => summary(def, latest.get(def.id) ?? null))
}

export async function getConfigModule(
  db: Database,
  id: string,
  opts: { historyLimit?: number; registry?: ConfigRegistry } = {},
): Promise<ConfigModuleDetail> {
  const def = moduleOf(opts.registry ?? CONFIG_REGISTRY, id)
  const limit = Math.max(1, Math.min(200, Math.floor(opts.historyLimit ?? 50)))
  // One more than shown, so the oldest shown version has something to diff against.
  const rows = await withOpsPortal(db, (tx) =>
    tx
      .select()
      .from(configVersions)
      .where(eq(configVersions.module, id))
      .orderBy(desc(configVersions.version))
      .limit(limit + 1),
  )
  const versions = rows.map(toRow)
  const latest = versions[0] ?? null
  const eff = effectiveDocument(def, latest?.overrides ?? null)
  const valueAt = (v: ConfigVersionRow | undefined) => {
    const e = effectiveDocument(def, v?.overrides ?? null)
    return e.ok ? e.value : null
  }
  // Versions are numbered 1, 2, 3...: the one before a row is the next row, or the defaults.
  const history = versions.slice(0, limit).map((v, i) => {
    const prevRow = versions[i + 1]
    const prev = prevRow ? valueAt(prevRow) : def.defaults
    const cur = valueAt(v)
    const { module: _m, ...rest } = v
    return { ...rest, changes: prev !== null && cur !== null ? diffLeaves(prev, cur) : [] }
  })
  return {
    ...summary(def, latest),
    defaults: def.defaults,
    effective: eff.ok ? eff.value : def.defaults,
    overrides: latest?.overrides ?? {},
    issues: eff.ok ? [] : eff.issues,
    history,
  }
}

export type ConfigPreview = { overrides: JsonObject; effective: unknown; changes: ConfigChange[] }

/** Validates a full document and returns what a publish would store and change. */
export async function previewConfig(
  db: Database,
  id: string,
  document: unknown,
  registry: ConfigRegistry = CONFIG_REGISTRY,
): Promise<ConfigPreview & { baseVersion: number }> {
  const def = moduleOf(registry, id)
  const latest = await withOpsPortal(db, (tx) => latestRow(tx, id))
  const current = effectiveDocument(def, latest?.overrides ?? null)
  const plan = planPublish(def, current.ok ? current.value : def.defaults, document)
  if (!plan.ok) throw new OpsPortalError('config_invalid', plan.issues)
  return {
    overrides: plan.overrides,
    effective: plan.effective,
    changes: plan.changes,
    baseVersion: latest?.version ?? 0,
  }
}

function requireAdmin(actor: OpsActor) {
  if (!hasRole(actor.role, 'admin')) throw new OpsPortalError('forbidden')
}

const NOTE_MAX = 500
const cleanNote = (note: string | undefined) => (note ?? '').trim().slice(0, NOTE_MAX)

async function insertVersion(
  tx: Tx,
  actor: OpsActor,
  def: ConfigModuleDefinition,
  latest: ConfigVersionRow | null,
  v: {
    overrides: JsonObject
    kind: 'publish' | 'rollback'
    rollbackOf: number | null
    note: string
  },
): Promise<ConfigVersionRow> {
  const version = (latest?.version ?? 0) + 1
  const [row] = await tx
    .insert(configVersions)
    .values({
      module: def.id,
      version,
      overrides: v.overrides,
      kind: v.kind,
      rollbackOf: v.rollbackOf,
      note: v.note,
      createdBy: actorName(actor),
    })
    .returning()
  await audit(tx, actor, {
    action: v.kind === 'publish' ? 'config_published' : 'config_rolled_back',
    targetType: 'config_module',
    targetId: def.id,
    before: { version: latest?.version ?? 0, overrides: latest?.overrides ?? {} },
    after: {
      version,
      overrides: v.overrides,
      ...(v.rollbackOf !== null ? { rollbackOf: v.rollbackOf } : {}),
    },
  })
  return toRow(row!)
}

/** Runs a version write; a concurrent writer that won the same number is a version conflict. */
async function versionWrite<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await withOpsPortal(db, fn)
  } catch (e) {
    if (isUniqueViolation(e, 'config_versions_module_version_key')) {
      throw new OpsPortalError('config_version_conflict')
    }
    throw e
  }
}

/**
 * Publishes a full document as the module's next version (admins only). `baseVersion` is the
 * version the editor started from: another publish in between is a conflict, never overwritten.
 */
export async function publishConfig(
  db: Database,
  actor: OpsActor,
  id: string,
  input: { document: unknown; note?: string; baseVersion: number },
  registry: ConfigRegistry = CONFIG_REGISTRY,
): Promise<ConfigVersionRow> {
  requireAdmin(actor)
  const def = moduleOf(registry, id)
  return versionWrite(db, async (tx) => {
    const latest = await latestRow(tx, id)
    if ((latest?.version ?? 0) !== input.baseVersion)
      throw new OpsPortalError('config_version_conflict')
    const current = effectiveDocument(def, latest?.overrides ?? null)
    const plan = planPublish(def, current.ok ? current.value : def.defaults, input.document)
    if (!plan.ok) throw new OpsPortalError('config_invalid', plan.issues)
    // Nothing changes when the effective value is the same and the stored form already matches.
    if (plan.changes.length === 0 && current.ok) throw new OpsPortalError('config_unchanged')
    return insertVersion(tx, actor, def, latest, {
      overrides: plan.overrides,
      kind: 'publish',
      rollbackOf: null,
      note: cleanNote(input.note),
    })
  })
}

/**
 * Appends a version with the overrides of `toVersion` (admins only). The history stays; the
 * effective value afterwards equals the one `toVersion` had.
 */
export async function rollbackConfig(
  db: Database,
  actor: OpsActor,
  id: string,
  input: { toVersion: number; note?: string; baseVersion: number },
  registry: ConfigRegistry = CONFIG_REGISTRY,
): Promise<ConfigVersionRow> {
  requireAdmin(actor)
  const def = moduleOf(registry, id)
  return versionWrite(db, async (tx) => {
    const latest = await latestRow(tx, id)
    if ((latest?.version ?? 0) !== input.baseVersion)
      throw new OpsPortalError('config_version_conflict')
    if (!latest || input.toVersion < 0 || input.toVersion >= latest.version) {
      throw new OpsPortalError('config_version_not_found')
    }
    // Version 0 is "the defaults": rolling back to it stores an empty override.
    let overrides: JsonObject = {}
    if (input.toVersion !== 0) {
      const [target] = await tx
        .select()
        .from(configVersions)
        .where(and(eq(configVersions.module, id), eq(configVersions.version, input.toVersion)))
      if (!target) throw new OpsPortalError('config_version_not_found')
      overrides = toRow(target).overrides
    }
    const restored = effectiveDocument(def, overrides)
    if (!restored.ok) throw new OpsPortalError('config_invalid', restored.issues)
    return insertVersion(tx, actor, def, latest, {
      overrides,
      kind: 'rollback',
      rollbackOf: input.toVersion,
      note: cleanNote(input.note),
    })
  })
}
