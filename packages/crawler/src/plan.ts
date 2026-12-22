import { findArea, localityUnits, type Area } from './area'
import { CrawlError } from './errors'
import type { SourceAdapter } from './sources/types'

/*
 * What a run of a paid source would ask and cost, without asking (the CLI's dry run, ADR
 * 0058). It needs no key and no database, so it cannot tell which units are not due: the
 * figures are the most a run would spend.
 */

export type SourcePlan = {
  units: number
  /** Requests the area needs in all, before the caps. */
  requests: number
  costMicros: number
  /** What one run may do within its caps. */
  capped: { requests: number; costMicros: number }
  queries: { unit: string; query: string; costMicros: number; withinCaps: boolean }[]
}

export function planSource(
  adapter: SourceAdapter,
  areas: Area[],
  areaId: string,
  opts: { maxUnits?: number; maxRequests: number; maxCostMicros: number },
): SourcePlan {
  const area = findArea(areas, areaId)
  if (!area) throw new CrawlError('unknown_area', false)
  if (!adapter.plan || adapter.granularity !== 'locality') {
    throw new CrawlError('plan_not_supported', false)
  }
  const province = area.province ? (findArea(areas, area.province) ?? null) : null
  const units = localityUnits(area).slice(0, opts.maxUnits)
  const plan: SourcePlan = {
    units: units.length,
    requests: 0,
    costMicros: 0,
    capped: { requests: 0, costMicros: 0 },
    queries: [],
  }
  for (const unit of units) {
    for (const q of adapter.plan({ area, province, unit })) {
      plan.requests++
      plan.costMicros += q.costMicros
      const withinCaps =
        plan.capped.requests < opts.maxRequests &&
        plan.capped.costMicros + q.costMicros <= opts.maxCostMicros
      if (withinCaps) {
        plan.capped.requests++
        plan.capped.costMicros += q.costMicros
      }
      plan.queries.push({ unit: unit.key, ...q, withinCaps })
    }
  }
  return plan
}
