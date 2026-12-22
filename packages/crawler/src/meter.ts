/*
 * Spending on a paid discovery API (ADR 0058). A call is reserved at its worst-case cost
 * before it is sent and settled to what it cost. The worker binds this to @scm/core's
 * crawl_api_usage, whose row locks hold the caps across parallel workers.
 */

export type ApiBudgetCode = 'budget_requests' | 'budget_cost'
export type ApiCall =
  | {
      ok: true
      /** Replaces the reservation by the real cost. Later calls do nothing. */
      settle(costMicros: number): Promise<void>
    }
  | { ok: false; code: ApiBudgetCode }

export interface ApiMeter {
  reserve(runId: string, costMicros: number): Promise<ApiCall>
}

export type ApiCaps = { maxRequestsPerRun: number; dailyCostMicros: number }

/** In-memory meter (tests, no database). */
export function memoryApiMeter(caps: ApiCaps) {
  const requests = new Map<string, number>()
  const m: ApiMeter & { costMicros: number } = {
    costMicros: 0,
    async reserve(runId, estimate) {
      const n = requests.get(runId) ?? 0
      if (n + 1 > caps.maxRequestsPerRun) return { ok: false, code: 'budget_requests' }
      if (m.costMicros + estimate > caps.dailyCostMicros) return { ok: false, code: 'budget_cost' }
      requests.set(runId, n + 1)
      m.costMicros += estimate
      let settled = false
      return {
        ok: true,
        async settle(actual) {
          if (settled) return
          settled = true
          m.costMicros += actual - estimate
        },
      }
    },
  }
  return m
}
