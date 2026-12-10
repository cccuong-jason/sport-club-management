import { z } from 'zod'
import { GeneratedNameLabel } from './venue-ingest'

/*
 * The internal ops portal (ADR 0044): staff, the crawl's run log, requests, sources, work lists,
 * the snapshot viewer, the config store, secrets (set / not set) and the audit log.
 */

const Instant = z.iso.datetime({ offset: true })
const Code = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)
const SourceId = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)
const AreaId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/)
const ModuleId = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)
const Counts = z.record(z.string(), z.number())
const Limit = (max = 100, fallback = 50) =>
  z.coerce.number().int().min(1).max(max).default(fallback)
const Cursor = z.string().min(1).max(500)

export const StaffRole = z.enum(['viewer', 'operator', 'admin'])
export type StaffRole = z.infer<typeof StaffRole>

/** Who the caller is to the portal. Tokens have no user. */
export const OpsMe = z.object({
  kind: z.enum(['staff', 'token']),
  id: z.string(),
  role: StaffRole,
})
export type OpsMe = z.input<typeof OpsMe>

// ---- runs ------------------------------------------------------------------------------

export const OpsRunStatus = z.enum(['running', 'succeeded', 'failed', 'stopped'])

export const OpsRunView = z.object({
  id: z.uuid(),
  areaId: z.string(),
  sourceId: z.string().nullable(),
  source: z.string(),
  trigger: z.string(),
  dryRun: z.boolean(),
  status: OpsRunStatus,
  stopReason: z.string().nullable(),
  startedAt: Instant,
  finishedAt: Instant.nullable(),
  deadlineAt: Instant,
  jobsPending: z.number().int(),
  /** Per-step counts: discovered, pagesFetched, snapshots, extracted, candidates, emitted... */
  counts: Counts,
  maxPages: z.number().int(),
  maxLlmTokens: z.number().int(),
  /** Ingest outcomes by name. */
  outcomes: Counts,
  /** Skip and error reasons by code. */
  reasons: Counts,
  lastErrorCode: z.string().nullable(),
})
export type OpsRunView = z.input<typeof OpsRunView>

export const OpsRunList = z.object({
  items: z.array(OpsRunView),
  nextCursor: z.string().nullable(),
})
export const OpsRunListQuery = z.object({
  cursor: Cursor.optional(),
  limit: Limit(),
  area: AreaId.optional(),
  source: SourceId.optional(),
  status: OpsRunStatus.optional(),
})

export const OpsSnapshotMeta = z.object({
  key: z.string(),
  source: z.string(),
  sourceRef: z.string(),
  url: z.string().nullable(),
  kind: z.string(),
  contentType: z.string(),
  byteSize: z.number().int(),
  httpStatus: z.number().int().nullable(),
  fetchedAt: Instant,
})

export const OpsRunDetail = OpsRunView.extend({
  requestId: z.uuid().nullable(),
  snapshots: z.array(OpsSnapshotMeta),
  snapshotsNextCursor: z.string().nullable(),
})
export type OpsRunDetail = z.input<typeof OpsRunDetail>
export const OpsRunParams = z.object({ runId: z.uuid() })
export const OpsRunDetailQuery = z.object({
  snapshotsCursor: z.string().max(500).optional(),
  snapshotsLimit: Limit(100, 50),
})

export const RunRequestStatus = z.enum(['pending', 'started', 'failed', 'cancelled'])
export const RunRequestResult = z.union([z.object({ runId: z.uuid() }), z.object({ error: Code })])
export const OpsRunRequestView = z.object({
  id: z.uuid(),
  areaId: z.string(),
  sourceIds: z.array(z.string()),
  dryRun: z.boolean(),
  force: z.boolean(),
  maxPages: z.number().int().nullable(),
  status: RunRequestStatus,
  results: z.record(z.string(), RunRequestResult),
  requestedBy: z.string(),
  requestedAt: Instant,
  claimedAt: Instant.nullable(),
  finishedAt: Instant.nullable(),
})
export type OpsRunRequestView = z.input<typeof OpsRunRequestView>
export const OpsRunRequestList = z.object({
  items: z.array(OpsRunRequestView),
  nextCursor: z.string().nullable(),
})
export const OpsRunRequestQuery = z.object({
  cursor: z.uuid().optional(),
  limit: Limit(100, 20),
  status: RunRequestStatus.optional(),
})
export const OpsRunRequestInput = z
  .object({
    areaId: AreaId,
    sourceIds: z.array(SourceId).min(1).max(20),
    dryRun: z.boolean(),
    force: z.boolean().default(false),
    maxPages: z.number().int().min(1).max(100_000).nullable().default(null),
  })
  .strict()
export type OpsRunRequestInput = z.input<typeof OpsRunRequestInput>
export const OpsRunRequestParams = z.object({ requestId: z.uuid() })

// ---- snapshot viewer -------------------------------------------------------------------

export const SnapshotContent = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    truncated: z.boolean(),
    /** How many of each kind of personal data were masked. */
    redacted: z.object({
      email: z.number().int(),
      phone: z.number().int(),
      idNumber: z.number().int(),
      profile: z.number().int(),
      /** Numbers left visible because a venue lists them publicly in venue truth. */
      venuePhonesShown: z.number().int(),
    }),
  }),
  z.object({ kind: z.literal('binary') }),
  z.object({ kind: z.literal('gone') }),
])
export const OpsSnapshotView = OpsSnapshotMeta.extend({
  runId: z.uuid().nullable(),
  content: SnapshotContent,
})
export type OpsSnapshotView = z.input<typeof OpsSnapshotView>
export const OpsSnapshotQuery = z.object({ key: z.string().min(1).max(500) })

// ---- sources and areas -----------------------------------------------------------------

export const OpsSourceView = z.object({
  id: z.string(),
  adapter: z.string(),
  candidateSource: z.string(),
  description: z.string(),
  baseUrl: z.string().nullable(),
  host: z.string().nullable(),
  robotsPolicy: z.string(),
  enabled: z.boolean(),
  granularity: z.string(),
  priority: z.number().int(),
  rateLimitMs: z.number().int(),
  recrawlDays: z.number().int(),
  effectiveRateLimitMs: z.number().int(),
  effectiveRecrawlDays: z.number().int(),
  hostIntervalMs: z.number().int().nullable(),
  licence: z.string().nullable(),
  licenceUrl: z.string().nullable(),
  attribution: z.string().nullable(),
  lastRunId: z.uuid().nullable(),
  lastRunAt: Instant.nullable(),
  lastStatus: z.string().nullable(),
  lastStats: Counts,
  updatedAt: Instant,
})
export type OpsSourceView = z.input<typeof OpsSourceView>
export const OpsSourceList = z.object({ items: z.array(OpsSourceView) })
export const OpsSourceParams = z.object({ sourceId: SourceId })

export const OpsAreaView = z.object({
  id: z.string(),
  name: z.string(),
  nameEn: z.string().nullable(),
  kind: z.string(),
  provinceId: z.string().nullable(),
})
export const OpsAreaList = z.object({ items: z.array(OpsAreaView) })

// ---- frontier and cells ----------------------------------------------------------------

export const FrontierStatus = z.enum(['queued', 'claimed', 'done', 'failed'])
export const OpsFrontierEntry = z.object({
  id: z.uuid(),
  url: z.string(),
  host: z.string(),
  sourceId: z.string(),
  originSourceId: z.string(),
  areaId: z.string().nullable(),
  priority: z.number().int(),
  status: FrontierStatus,
  attempts: z.number().int(),
  dueAt: Instant.nullable(),
  leaseUntil: Instant.nullable(),
  lastErrorCode: z.string().nullable(),
  lastFetchedAt: Instant.nullable(),
  updatedAt: Instant,
})
export type OpsFrontierEntry = z.input<typeof OpsFrontierEntry>
export const OpsFrontierList = z.object({
  items: z.array(OpsFrontierEntry),
  nextCursor: z.string().nullable(),
})
export const OpsFrontierQuery = z.object({
  cursor: z.uuid().optional(),
  limit: Limit(),
  source: SourceId.optional(),
  status: FrontierStatus.optional(),
  host: z.string().max(253).optional(),
  area: AreaId.optional(),
})
export const OpsFrontierParams = z.object({ entryId: z.uuid() })

export const CellStatus = z.enum(['pending', 'running', 'done', 'failed'])
export const OpsCellView = z.object({
  areaId: z.string(),
  sourceId: z.string(),
  cellKey: z.string(),
  status: CellStatus,
  attempts: z.number().int(),
  dueAt: Instant.nullable(),
  leaseUntil: Instant.nullable(),
  lastRunId: z.uuid().nullable(),
  lastErrorCode: z.string().nullable(),
  found: z.number().int(),
  finishedAt: Instant.nullable(),
  updatedAt: Instant,
})
export type OpsCellView = z.input<typeof OpsCellView>
export const OpsCellList = z.object({
  items: z.array(OpsCellView),
  nextCursor: z.string().nullable(),
})
export const OpsCellQuery = z.object({
  cursor: Cursor.optional(),
  limit: Limit(),
  area: AreaId.optional(),
  source: SourceId.optional(),
  status: CellStatus.optional(),
})
export const OpsCellRef = z
  .object({
    areaId: AreaId,
    sourceId: SourceId,
    cellKey: z.string().regex(/^(area|g[0-9.]+:[0-9]+|l:[a-z0-9-]{1,60})$/),
  })
  .strict()
export type OpsCellRef = z.input<typeof OpsCellRef>

// ---- reviews ---------------------------------------------------------------------------

export const FlaggedClosureView = z.object({
  venueId: z.uuid(),
  slug: z.string(),
  displayName: z.string(),
  nameLabel: GeneratedNameLabel.nullable(),
  since: Instant,
  lastDecisionId: z.uuid(),
})
export const FlaggedClosureList = z.object({
  items: z.array(FlaggedClosureView),
  nextCursor: z.string().nullable(),
})
export const FlaggedClosureQuery = z.object({ cursor: Cursor.optional(), limit: Limit() })

// ---- overview --------------------------------------------------------------------------

export const BlockKind = z.enum(['robots', 'checkpoint', 'http_4xx', 'http_5xx', 'network'])
export const OpsOverview = z.object({
  asOf: Instant,
  runs24h: z.object({
    running: z.number().int(),
    succeeded: z.number().int(),
    failed: z.number().int(),
    stopped: z.number().int(),
  }),
  recentRuns: z.array(OpsRunView),
  recentFailures: z.array(OpsRunView),
  blocked: z.array(
    z.object({
      sourceId: z.string(),
      kind: BlockKind,
      code: z.string(),
      count: z.number().int(),
      lastSeenAt: Instant,
    }),
  ),
  queue: z.object({
    frontierDue: z.number().int(),
    frontierClaimed: z.number().int(),
    cellsDue: z.number().int(),
    cellsRunning: z.number().int(),
    jobsPending: z.number().int(),
    runRequestsPending: z.number().int(),
  }),
  coverage: z.object({
    asOf: Instant.nullable(),
    totals: z.object({ venues: z.number().int() }),
    provinces: z.array(
      z.object({
        provinceId: z.string(),
        venues: z.number().int(),
        withPrice: z.number().int(),
        withPhone: z.number().int(),
        withLocation: z.number().int(),
        verified: z.number().int(),
      }),
    ),
  }),
})
export type OpsOverview = z.input<typeof OpsOverview>

// ---- config ----------------------------------------------------------------------------

export const ConfigIssueView = z.object({
  path: z.string(),
  code: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
})
export const ConfigChangeView = z.object({
  path: z.string(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
})
export const ConfigModuleSummary = z.object({
  id: z.string(),
  liveConsumers: z.array(z.string()),
  envOverrides: z.array(z.string()),
  version: z.number().int().nonnegative(),
  updatedAt: Instant.nullable(),
  updatedBy: z.string().nullable(),
  status: z.enum(['ok', 'invalid']),
})
export const ConfigModuleList = z.object({ items: z.array(ConfigModuleSummary) })
export const ConfigVersionView = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  overrides: z.record(z.string(), z.unknown()),
  kind: z.enum(['publish', 'rollback']),
  rollbackOf: z.number().int().nonnegative().nullable(),
  note: z.string(),
  createdBy: z.string(),
  createdAt: Instant,
})
export const ConfigModuleDetail = ConfigModuleSummary.extend({
  defaults: z.unknown(),
  effective: z.unknown(),
  overrides: z.record(z.string(), z.unknown()),
  issues: z.array(ConfigIssueView),
  history: z.array(ConfigVersionView.extend({ changes: z.array(ConfigChangeView) })),
})
export type ConfigModuleDetail = z.input<typeof ConfigModuleDetail>
export const ConfigModuleParams = z.object({ moduleId: ModuleId })
export const ConfigPreviewInput = z.object({ document: z.record(z.string(), z.unknown()) }).strict()
export const ConfigPreview = z.object({
  baseVersion: z.number().int().nonnegative(),
  overrides: z.record(z.string(), z.unknown()),
  effective: z.unknown(),
  changes: z.array(ConfigChangeView),
})
export const ConfigPublishInput = z
  .object({
    document: z.record(z.string(), z.unknown()),
    note: z.string().max(500).default(''),
    baseVersion: z.number().int().nonnegative(),
  })
  .strict()
export type ConfigPublishInput = z.input<typeof ConfigPublishInput>
export const ConfigRollbackInput = z
  .object({
    toVersion: z.number().int().nonnegative(),
    note: z.string().max(500).default(''),
    baseVersion: z.number().int().nonnegative(),
  })
  .strict()
export type ConfigRollbackInput = z.input<typeof ConfigRollbackInput>

// ---- secrets and audit -----------------------------------------------------------------

export const ServiceSecretView = z.object({
  service: z.enum(['web', 'api', 'worker']),
  name: z.string(),
  isSet: z.boolean(),
  reportedAt: Instant,
})
export const ServiceSecretList = z.object({ items: z.array(ServiceSecretView) })

export const AuditEntryView = z.object({
  id: z.uuid(),
  actor: z.string(),
  actorName: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  at: Instant,
})
export const AuditList = z.object({
  items: z.array(AuditEntryView),
  nextCursor: z.string().nullable(),
})
export const AuditQuery = z.object({
  cursor: z.uuid().optional(),
  limit: Limit(),
  targetType: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .optional(),
  targetId: z.string().max(300).optional(),
})
