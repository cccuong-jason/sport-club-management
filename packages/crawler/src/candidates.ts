import { createHash } from 'node:crypto'
import {
  observationInput,
  venueCandidate,
  type GeneratedNameLabel,
  type ObservationInput,
  type VenueCandidate,
} from '@scm/contract'
import type { CrawlSourceKind } from './store'

type Field = ObservationInput['field']
type ValueOf<F extends Field> = Extract<ObservationInput, { field: F }>['value']

/**
 * Collects observations about one venue from one document, then validates
 * them against the shared contract. Invalid observations are dropped one by
 * one (and counted) instead of failing the whole candidate.
 */
export function candidateBuilder(common: {
  source: CrawlSourceKind
  sourceRef: string
  fetchedAt: string
  evidenceKey: string | null
  extractor: string
  /** Default observedAt (the document's own date, else fetchedAt). */
  observedAt: string
  /**
   * The generated label of a venue nobody named (ADR 0040). Used only when no name
   * observation survives validation; a real name always wins.
   */
  nameLabel?: GeneratedNameLabel | null
  /** sha256 of the text the observations were read from (copies are one witness). */
  evidenceHash?: string | null
}) {
  const raw: unknown[] = []
  return {
    add<F extends Field>(
      field: F,
      value: ValueOf<F> | null | undefined,
      opts: { confidence: number; observedAt?: string | null },
    ) {
      if (value === null || value === undefined) return
      if (Array.isArray(value) && value.length === 0) return
      raw.push({
        field,
        value,
        source: common.source,
        sourceRef: common.sourceRef,
        observedAt: opts.observedAt ?? common.observedAt,
        fetchedAt: common.fetchedAt,
        evidenceKey: common.evidenceKey,
        extractor: common.extractor,
        extractorConfidence: Math.round(Math.min(1, Math.max(0, opts.confidence)) * 100) / 100,
        ...(common.evidenceHash ? { evidenceHash: common.evidenceHash } : {}),
      })
    },
    /**
     * The candidate, or null when no valid name survived (and no generated label stands in).
     * `dropped` counts invalid observations.
     */
    build(): { candidate: VenueCandidate | null; dropped: number } {
      const valid: ObservationInput[] = []
      const seen = new Set<string>()
      let dropped = 0
      for (const o of raw) {
        const r = observationInput.safeParse(o)
        if (!r.success) {
          dropped++
          continue
        }
        // The same value read twice from one document (a label and a link) is one observation;
        // the same value at another time (a dated review) is another.
        const key = `${r.data.field}\u0000${r.data.observedAt}\u0000${canonicalJson(r.data.value)}`
        if (seen.has(key)) continue
        seen.add(key)
        valid.push(r.data)
      }
      const named = valid.some((o) => o.field === 'name')
      const c = venueCandidate.safeParse({
        source: common.source,
        sourceRef: common.sourceRef,
        fetchedAt: common.fetchedAt,
        observations: valid,
        ...(!named && common.nameLabel ? { nameLabel: common.nameLabel } : {}),
      })
      return { candidate: c.success ? c.data : null, dropped }
    },
  }
}

/** Stable JSON (sorted keys), for hashing. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v)
}

export const sha256Hex = (data: string | Uint8Array) =>
  createHash('sha256').update(data).digest('hex')

/** Idempotency key of a candidate: same content, same key. */
export const candidateKey = (c: VenueCandidate) => sha256Hex(canonicalJson(c)).slice(0, 32)
