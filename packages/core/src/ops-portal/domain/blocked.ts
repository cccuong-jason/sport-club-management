/*
 * Blocked sources on the overview (ADR 0044): a run that ended on, or mostly hit, one of these
 * codes means the source is being refused, not that the crawler is broken. Pure.
 */

export const BLOCK_KINDS = ['robots', 'checkpoint', 'http_4xx', 'http_5xx', 'network'] as const
export type BlockKind = (typeof BLOCK_KINDS)[number]

export const BLOCK_CODES: Readonly<Record<string, BlockKind>> = {
  robots_disallowed: 'robots',
  search_challenged: 'checkpoint',
  social_source_halted: 'checkpoint',
  upstream_denied: 'http_4xx',
  upstream_rejected: 'http_4xx',
  rate_limited: 'http_4xx',
  upstream_error: 'http_5xx',
  upstream_busy: 'http_5xx',
  index_unavailable: 'http_5xx',
  index_busy: 'http_5xx',
  network_error: 'network',
}

export const blockKindOf = (code: string | null | undefined): BlockKind | null =>
  (code && BLOCK_CODES[code]) || null

export type RunForBlock = {
  sourceId: string | null
  status: string
  stopReason: string | null
  lastErrorCode: string | null
  reasons: Record<string, number>
  startedAt: string
}

export type BlockedSource = {
  sourceId: string
  kind: BlockKind
  code: string
  /** How often the code was hit in the considered runs. */
  count: number
  lastSeenAt: string
}

/**
 * Per source, the most frequent blocking code across its runs, when its latest run ended on a
 * blocking code or a blocking code is the most frequent reason of that run. Runs newest first.
 */
export function blockedSources(runs: readonly RunForBlock[]): BlockedSource[] {
  const bySource = new Map<string, RunForBlock[]>()
  for (const r of runs) {
    if (!r.sourceId) continue
    const list = bySource.get(r.sourceId) ?? []
    list.push(r)
    bySource.set(r.sourceId, list)
  }
  const out: BlockedSource[] = []
  for (const [sourceId, list] of bySource) {
    const sorted = [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    const latest = sorted[0]!
    const topReason = Object.entries(latest.reasons)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
    const ended = latest.status !== 'running' ? (latest.stopReason ?? latest.lastErrorCode) : null
    const trigger = [ended, topReason].find((c) => blockKindOf(c)) ?? null
    if (!trigger) continue
    const totals = new Map<string, number>()
    for (const r of sorted) {
      for (const [code, n] of Object.entries(r.reasons)) {
        if (!blockKindOf(code) || n <= 0) continue
        totals.set(code, (totals.get(code) ?? 0) + n)
      }
    }
    const [code, n] = [...totals.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0] ?? [trigger, 0]
    const lastSeenAt =
      sorted.find((r) => (r.reasons[code] ?? 0) > 0 || r.stopReason === code)?.startedAt ??
      latest.startedAt
    out.push({ sourceId, kind: blockKindOf(code)!, code, count: Math.max(n, 1), lastSeenAt })
  }
  return out.sort((a, b) => a.sourceId.localeCompare(b.sourceId))
}
