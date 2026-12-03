import type { ObservationField, SourceKind } from '@scm/contract'

/** What scoring needs to know about one stored observation. */
export type ScoredObservation = {
  field: ObservationField
  value: unknown
  source: SourceKind
  sourceRef: string
  observedAt: Date
  evidenceHash?: string | null
  extractorConfidence?: number | null
  /** Extra multiplier (reporter reputation, operator down-weighting). Default 1. */
  weight?: number | null
  reporterUserId?: string | null
}

/** The computed truth of one field (or one price slot / photo) of a venue. */
export type FieldScore = {
  value: unknown
  confidence: number
  lastVerifiedAt: Date | null
  supportingSources: number
  conflicting: boolean
}
