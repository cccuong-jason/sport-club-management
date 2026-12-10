'use server'

import { revalidatePath } from 'next/cache'
import {
  auditAfter,
  cancelOpsRun,
  decidePriorProposal,
  liveVenueTruthConfig,
  cancelOpsRunRequest,
  isOpsPortalError,
  keepVenueMatchSeparate,
  mergeVenueMatch,
  previewConfig,
  publishConfig,
  requestOpsRun,
  rollbackConfig,
  setOpsSourceEnabled,
  updateOpsCell,
  updateOpsFrontierEntry,
  type ConfigChange,
  type OpsIssue,
} from '@scm/core'
import {
  getStaff,
  opsConfig,
  staffAction,
  venueActorOf,
  type StaffActionResult,
} from '@/lib/server/staff'
import { getDb } from '@/lib/server/db'

/* Server actions of the ops portal (ADR 0044). Every write is audited in core. */

const refresh = () => revalidatePath('/[locale]/ops', 'layout')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function setSourceEnabledAction(sourceId: string, enabled: boolean) {
  const r = await staffAction(
    'operator',
    async (db, s) =>
      setOpsSourceEnabled(
        db,
        s.actor,
        sourceId,
        enabled,
        await (await opsConfig()).get('crawl_politeness'),
      ),
    { success: enabled ? 'opsSourceEnabled' : 'opsSourceDisabled' },
  )
  refresh()
  return r
}

export async function requestRunAction(form: FormData) {
  const maxPages = Number(form.get('maxPages') || 0)
  const r = await staffAction(
    'operator',
    (db, s) =>
      requestOpsRun(db, s.actor, {
        areaId: String(form.get('areaId') ?? ''),
        sourceIds: form.getAll('sourceIds').map(String),
        dryRun: form.get('dryRun') === 'on',
        force: form.get('force') === 'on',
        maxPages: Number.isInteger(maxPages) && maxPages > 0 ? Math.min(maxPages, 100_000) : null,
      }),
    { success: 'opsRunRequested' },
  )
  refresh()
  return r
}

export async function cancelRunAction(runId: string) {
  const r = await staffAction('operator', (db, s) => cancelOpsRun(db, s.actor, runId), {
    success: 'opsRunCancelled',
  })
  refresh()
  return r
}

export async function cancelRunRequestAction(requestId: string) {
  const r = await staffAction('operator', (db, s) => cancelOpsRunRequest(db, s.actor, requestId), {
    success: 'opsRequestCancelled',
  })
  refresh()
  return r
}

export async function updateFrontierAction(entryId: string, action: 'requeue' | 'done') {
  const r = await staffAction(
    'operator',
    (db, s) => updateOpsFrontierEntry(db, s.actor, entryId, action),
    {
      success: action === 'done' ? 'opsMarkedDone' : 'opsRequeued',
    },
  )
  refresh()
  return r
}

export async function updateCellAction(
  ref: { areaId: string; sourceId: string; cellKey: string },
  action: 'requeue' | 'done',
) {
  const r = await staffAction('operator', (db, s) => updateOpsCell(db, s.actor, ref, action), {
    success: action === 'done' ? 'opsMarkedDone' : 'opsRequeued',
  })
  refresh()
  return r
}

export type PreviewResult =
  | { ok: true; changes: ConfigChange[]; baseVersion: number }
  | {
      ok: false
      code: 'forbidden' | 'opsConfigInvalid' | 'notFound' | 'unexpected'
      issues: OpsIssue[]
    }

/** Validates a document and returns its diff, or its field issues (shown in place). */
export async function previewConfigAction(
  moduleId: string,
  document: unknown,
): Promise<PreviewResult> {
  const staff = await getStaff()
  if (!staff || staff.actor.role !== 'admin') return { ok: false, code: 'forbidden', issues: [] }
  try {
    const p = await previewConfig(await getDb(), moduleId, document)
    return { ok: true, changes: p.changes, baseVersion: p.baseVersion }
  } catch (e) {
    if (isOpsPortalError(e)) {
      if (e.problemCode === 'config_invalid')
        return { ok: false, code: 'opsConfigInvalid', issues: [...e.issues] }
      return { ok: false, code: 'notFound', issues: [] }
    }
    console.error('[ops preview]', e)
    return { ok: false, code: 'unexpected', issues: [] }
  }
}

export async function publishConfigAction(
  moduleId: string,
  input: { document: unknown; note: string; baseVersion: number },
): Promise<StaffActionResult> {
  const r = await staffAction(
    'admin',
    (db, s) => publishConfig(db, s.actor, moduleId, { ...input, note: input.note.slice(0, 500) }),
    { success: 'opsConfigPublished', values: (v) => ({ version: v.version }) },
  )
  ;(await opsConfig()).invalidate()
  refresh()
  return r
}

export async function rollbackConfigAction(
  moduleId: string,
  input: { toVersion: number; baseVersion: number },
): Promise<StaffActionResult> {
  const r = await staffAction('admin', (db, s) => rollbackConfig(db, s.actor, moduleId, input), {
    success: 'opsConfigRolledBack',
    values: (v) => ({ version: v.version }),
  })
  ;(await opsConfig()).invalidate()
  refresh()
  return r
}

export async function decideMatchAction(pairId: string, decision: 'merge' | 'keep_separate') {
  const r = await staffAction(
    'operator',
    async (db, s) => {
      if (!UUID.test(pairId)) throw Object.assign(new Error('not found'), { code: 'not_found' })
      const actor = venueActorOf(s)
      const out =
        decision === 'merge'
          ? await mergeVenueMatch(db, actor, pairId, {})
          : await keepVenueMatchSeparate(db, actor, pairId, {})
      await auditAfter(db, s.actor, {
        action: decision === 'merge' ? 'venue_match_merged' : 'venue_match_kept_separate',
        targetType: 'venue_match',
        targetId: pairId,
        before: { status: 'open' },
        after: { status: decision === 'merge' ? 'merged' : 'kept_separate' },
      })
      return out
    },
    { success: decision === 'merge' ? 'opsMatchMerged' : 'opsMatchKeptSeparate' },
  )
  refresh()
  return r
}

/**
 * Approves or rejects a source prior proposal (ADR 0045). The prior in force is compared with
 * the config store's venue truth; the decision itself is recorded by core, the audit here.
 */
export async function decidePriorProposalAction(
  proposalId: string,
  decision: 'approved' | 'rejected',
) {
  const r = await staffAction(
    'operator',
    async (db, s) => {
      if (!UUID.test(proposalId)) throw Object.assign(new Error('not found'), { code: 'not_found' })
      const out = await decidePriorProposal(
        db,
        venueActorOf(s),
        { proposalId, decision },
        { base: await liveVenueTruthConfig(await opsConfig()) },
      )
      await auditAfter(db, s.actor, {
        action: decision === 'approved' ? 'source_prior_approved' : 'source_prior_rejected',
        targetType: 'source_prior_proposal',
        targetId: proposalId,
        before: { status: 'pending', prior: out.currentPrior },
        after: {
          status: out.status,
          prior: decision === 'approved' ? out.proposedPrior : out.currentPrior,
        },
      })
      return out
    },
    { success: decision === 'approved' ? 'opsProposalApproved' : 'opsProposalRejected' },
  )
  refresh()
  return r
}
