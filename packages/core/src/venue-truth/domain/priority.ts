import type { ObservationField, VerificationTaskKind } from '@scm/contract'

/** Facts a player needs before driving to a pitch. Missing ones count as confidence 0. */
export const KEY_FIELDS = ['name', 'location', 'contact', 'price', 'opening_hours'] as const
export type KeyField = (typeof KEY_FIELDS)[number]

type FactConfidence = { field: ObservationField; confidence: number }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

function keyConfidences(facts: readonly FactConfidence[]): Record<KeyField, number> {
  const of = (f: ObservationField) => facts.filter((x) => x.field === f).map((x) => x.confidence)
  const max = (xs: number[]) => (xs.length ? Math.max(...xs) : 0)
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)
  return {
    name: max(of('name')),
    location: max(of('location')),
    contact: max([...of('phone'), ...of('zalo')]),
    price: mean(of('price')),
    opening_hours: max(of('opening_hours')),
  }
}

/** One number for "how much can a player rely on this venue page" (mean over key facts). */
export function venueConfidence(facts: readonly FactConfidence[]): number {
  const c = keyConfidences(facts)
  const sum = KEY_FIELDS.reduce((n, k) => n + c[k], 0)
  return Math.round((sum / KEY_FIELDS.length) * 10_000) / 10_000
}

/** The weakest key fact: what a verification should ask about first. */
export function weakestKeyField(facts: readonly FactConfidence[]): KeyField {
  const c = keyConfidences(facts)
  return KEY_FIELDS.reduce((worst, k) => (c[k] < c[worst] ? k : worst))
}

/** Verify-queue priority: demand weight x (1 - confidence). Popular, doubtful venues first. */
export function verificationPriority(demandWeight: number, confidence: number): number {
  return Math.max(0, demandWeight) * (1 - clamp01(confidence))
}

/** Ask by Zalo when there is a number to ask; otherwise an operator has to look. */
export function suggestVerificationKind(
  facts: readonly { field: ObservationField }[],
): VerificationTaskKind {
  return facts.some((f) => f.field === 'phone' || f.field === 'zalo')
    ? 'zalo_inquiry'
    : 'operator_review'
}
