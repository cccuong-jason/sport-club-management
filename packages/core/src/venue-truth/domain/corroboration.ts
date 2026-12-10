import type { ObservationField, SourceKind } from '@scm/contract'
import { valuesAgree } from './agreement'
import { DAY_MS, DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from './config'
import { groupIndependent, sourceFamily } from './independence'
import { canonicalJson } from './normalize'
import { mirrorLinks, organisationIndex, type OrganisationIndex } from './organisations'
import {
  JUDGE_ASSESSMENTS,
  VERIFIED_FIELDS,
  type FieldVerdictKind,
  type JudgeAssessment,
  type VerifiedField,
} from './corroboration-config'

/*
 * Cross-source corroboration (ADR 0045). Deterministic and always on: for each venue and
 * field, how many independent source families state the leading value now, whether current
 * sources disagree, and whether anything current is left at all.
 *
 *   corroborated   >= minFamilies independent families currently state the leading value
 *   single_source  one family currently states it, nobody contradicts it
 *   conflicting    current independent families state values that do not agree
 *   stale          no family stated anything within the field's window, or the LLM judge
 *                  found the leading value outdated in a newer reading of the snapshots
 *
 * Independence is venue truth's (ADR 0014/0036/0040, groupIndependent): one website, one
 * Facebook Page or group, one TikTok account, one player, one OSM object, and copies of one
 * text are one witness; so are the sites of one organisation (ADR 0048, organisations.ts). Derived sources (a geocoded pin computed from another source's
 * address, the LLM judge reading other sources' snapshots) are never witnesses.
 *
 * Pure and independent of the order of its input: witnesses and clusters are sorted by
 * content before any greedy step.
 */

export type CorroborationObservation = {
  id: string
  field: ObservationField
  factKey: string
  value: unknown
  source: SourceKind
  sourceRef: string
  observedAt: Date
  evidenceHash?: string | null
  reporterUserId?: string | null
  /** LLM judge observations only: what the judge said about `value`. */
  assessment?: string | null
  extractorConfidence?: number | null
}

export type EvidenceRole = 'support' | 'rival' | 'stale'

export type EvidenceRef = {
  observationId: string
  source: SourceKind
  family: string
  value: unknown
  observedAt: string
  role: EvidenceRole
}

export type JudgeOverlay = {
  assessment: JudgeAssessment
  value: unknown
  confidence: number | null
  observationId: string
  at: string
}

export type FieldVerdict = {
  field: VerifiedField
  factKey: string
  verdict: FieldVerdictKind
  /** The leading value (null for existence). */
  value: unknown
  /** Independent families currently stating the leading value (existence: any statement). */
  families: number
  /** Independent families currently stating something else. */
  rivalFamilies: number
  /** Newest statement of the leading value (existence: of anything). */
  newestAt: string | null
  evidence: EvidenceRef[]
  /** The newest judge assessment of this fact, when no source spoke after it. */
  judge: JudgeOverlay | null
}

export type IndependentWitness = {
  obs: CorroborationObservation
  family: string
  value: unknown
  key: string
  newest: number
  current: boolean
}

type Cluster = { key: string; value: unknown; witnesses: IndependentWitness[]; judged: boolean }

const isAssessment = (a: unknown): a is JudgeAssessment =>
  typeof a === 'string' && (JUDGE_ASSESSMENTS as readonly string[]).includes(a)

/** Newest first; ties by content, then id, so the pick never depends on input order. */
function newestFirst(a: CorroborationObservation, b: CorroborationObservation): number {
  const t = b.observedAt.getTime() - a.observedAt.getTime()
  if (t !== 0) return t
  const ka = canonicalJson(a.value)
  const kb = canonicalJson(b.value)
  if (ka !== kb) return ka < kb ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

const familyOf = (o: CorroborationObservation) =>
  sourceFamily(o.source, o.sourceRef, o.reporterUserId)

/**
 * Collapses observations into independent witnesses. A witness says what its newest
 * observation says (a source that changed its price is not two sources). Its family label is
 * the smallest family in the group, for display.
 */
export function independentWitnesses(
  obs: readonly CorroborationObservation[],
  currentFrom: number,
  orgOf?: (family: string) => string | null,
): IndependentWitness[] {
  return groupIndependent(obs, orgOf).map((idx) => {
    const members = idx.map((i) => obs[i]!).sort(newestFirst)
    const latest = members[0]!
    const family = members.map(familyOf).sort()[0]!
    return {
      obs: latest,
      family,
      value: latest.value,
      key: canonicalJson(latest.value),
      newest: latest.observedAt.getTime(),
      current: latest.observedAt.getTime() >= currentFrom,
    }
  })
}

const byContent = (a: IndependentWitness, b: IndependentWitness) =>
  a.key !== b.key
    ? a.key < b.key
      ? -1
      : 1
    : a.family < b.family
      ? -1
      : a.family > b.family
        ? 1
        : 0

function clustersOf(
  field: ObservationField,
  ws: IndependentWitness[],
  cfg: VenueTruthConfig,
): Cluster[] {
  const clusters: Cluster[] = []
  for (const w of [...ws].sort(byContent)) {
    const home = clusters.find((c) => valuesAgree(field, c.value, w.value, cfg))
    if (home) home.witnesses.push(w)
    else clusters.push({ key: w.key, value: w.value, witnesses: [w], judged: false })
  }
  return clusters
}

const newestOf = (c: Cluster) => Math.max(...c.witnesses.map((w) => w.newest))

function rank(a: Cluster, b: Cluster): number {
  return (
    b.witnesses.length - a.witnesses.length ||
    Number(b.judged) - Number(a.judged) ||
    newestOf(b) - newestOf(a) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )
}

const ref = (w: IndependentWitness, role: EvidenceRole): EvidenceRef => ({
  observationId: w.obs.id,
  source: w.obs.source,
  family: w.family,
  value: w.value,
  observedAt: w.obs.observedAt.toISOString(),
  role,
})

const ROLE_ORDER: Record<EvidenceRole, number> = { support: 0, rival: 1, stale: 2 }

function evidence(
  support: IndependentWitness[],
  rivals: IndependentWitness[],
  stale: IndependentWitness[],
  max: number,
): EvidenceRef[] {
  const all = [
    ...support.map((w) => ref(w, 'support')),
    ...rivals.map((w) => ref(w, 'rival')),
    ...stale.map((w) => ref(w, 'stale')),
  ]
  all.sort(
    (a, b) =>
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
      (a.observedAt < b.observedAt ? 1 : a.observedAt > b.observedAt ? -1 : 0) ||
      (a.observationId < b.observationId ? -1 : 1),
  )
  return all.slice(0, max)
}

/** The newest judge assessment of a fact, if no source spoke after it. */
function judgeOf(
  judged: readonly CorroborationObservation[],
  sourcesNewest: number,
): JudgeOverlay | null {
  const latest = [...judged].filter((o) => isAssessment(o.assessment)).sort(newestFirst)[0]
  if (!latest || latest.observedAt.getTime() < sourcesNewest) return null
  return {
    assessment: latest.assessment as JudgeAssessment,
    value: latest.value,
    confidence: latest.extractorConfidence ?? null,
    observationId: latest.id,
    at: latest.observedAt.toISOString(),
  }
}

/** The verdict of one field (or one price slot) from its observations. */
export function corroborateField(
  field: Exclude<VerifiedField, 'existence'>,
  factKey: string,
  observations: readonly CorroborationObservation[],
  now: Date,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
  orgOf?: (family: string) => string | null,
): FieldVerdict | null {
  const c = cfg.corroboration
  const derived = new Set(c.derivedSources)
  const own = observations.filter((o) => !derived.has(o.source))
  if (own.length === 0) return null
  const judged = observations.filter((o) => o.source === 'llm_assessment')
  const currentFrom = now.getTime() - c.staleAfterDays[field] * DAY_MS
  const witnesses = independentWitnesses(own, currentFrom, orgOf)
  const current = witnesses.filter((w) => w.current)
  const old = witnesses.filter((w) => !w.current)
  const judge = judgeOf(judged, Math.max(...witnesses.map((w) => w.newest)))

  if (current.length === 0) {
    // Nothing current: the newest statement is the best we know, and it is stale.
    const leading = [...old].sort((a, b) => b.newest - a.newest || byContent(a, b))[0]!
    return {
      field,
      factKey,
      verdict: 'stale',
      value: leading.value,
      families: 0,
      rivalFamilies: 0,
      newestAt: new Date(leading.newest).toISOString(),
      evidence: evidence([], [], old, c.maxEvidence),
      judge,
    }
  }

  const clusters = clustersOf(field, current, cfg)
  if (judge?.assessment === 'supported') {
    for (const cl of clusters) cl.judged = valuesAgree(field, cl.value, judge.value, cfg)
  }
  clusters.sort(rank)
  const [winner, ...rivals] = clusters as [Cluster, ...Cluster[]]
  const rivalWitnesses = rivals.flatMap((r) => r.witnesses)

  let verdict: FieldVerdictKind =
    rivals.length > 0
      ? 'conflicting'
      : winner.witnesses.length >= c.minFamilies
        ? 'corroborated'
        : 'single_source'
  if (
    verdict !== 'conflicting' &&
    judge?.assessment === 'outdated' &&
    valuesAgree(field, judge.value, winner.value, cfg)
  ) {
    verdict = 'stale'
  }

  return {
    field,
    factKey,
    verdict,
    value: winner.value,
    families: winner.witnesses.length,
    rivalFamilies: rivalWitnesses.length,
    newestAt: new Date(newestOf(winner)).toISOString(),
    evidence: evidence(winner.witnesses, rivalWitnesses, old, c.maxEvidence),
    judge,
  }
}

/**
 * Existence: does anyone currently list the venue at all? Every non-derived observation of
 * any field counts; a venue the closure-hint rule flagged while sources still list it is
 * `conflicting`.
 */
export function corroborateExistence(
  observations: readonly CorroborationObservation[],
  now: Date,
  closureFlagged: boolean,
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
  orgOf?: (family: string) => string | null,
): FieldVerdict | null {
  const c = cfg.corroboration
  const derived = new Set(c.derivedSources)
  const own = observations.filter((o) => !derived.has(o.source))
  if (own.length === 0) return null
  const currentFrom = now.getTime() - c.staleAfterDays.existence * DAY_MS
  const witnesses = independentWitnesses(own, currentFrom, orgOf)
  const current = witnesses.filter((w) => w.current)
  const old = witnesses.filter((w) => !w.current)
  const verdict: FieldVerdictKind =
    current.length === 0
      ? 'stale'
      : closureFlagged
        ? 'conflicting'
        : current.length >= c.minFamilies
          ? 'corroborated'
          : 'single_source'
  const newest = Math.max(...witnesses.map((w) => w.newest))
  return {
    field: 'existence',
    factKey: '',
    verdict,
    value: null,
    families: current.length,
    rivalFamilies: 0,
    newestAt: new Date(newest).toISOString(),
    evidence: evidence(current, [], old, c.maxEvidence),
    judge: null,
  }
}

const FIELD_SET = new Set<string>(VERIFIED_FIELDS)
const ORDER = new Map<string, number>(VERIFIED_FIELDS.map((f, i) => [f, i]))

/**
 * The organisation index one venue is judged with: the run's index (owner groups, site
 * phones) or the rules that need no data (sites, brands), plus this venue's mirror pages.
 */
export function venueOrganisations(
  observations: readonly Pick<
    CorroborationObservation,
    'source' | 'sourceRef' | 'field' | 'value'
  >[],
  base: OrganisationIndex = organisationIndex(),
): OrganisationIndex {
  return base.with(mirrorLinks(observations))
}

/**
 * Every verdict of one venue: existence, then one per verified field and fact key that has
 * observations from a non-derived source. Sorted by field, then fact key.
 */
export function corroborateVenue(
  observations: readonly CorroborationObservation[],
  now: Date,
  opts: { closureFlagged?: boolean; organisations?: OrganisationIndex } = {},
  cfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): FieldVerdict[] {
  const out: FieldVerdict[] = []
  const { orgOf } = venueOrganisations(observations, opts.organisations)
  const existence = corroborateExistence(
    observations,
    now,
    opts.closureFlagged ?? false,
    cfg,
    orgOf,
  )
  if (existence) out.push(existence)
  const groups = new Map<string, CorroborationObservation[]>()
  for (const o of observations) {
    if (!FIELD_SET.has(o.field)) continue
    const key = `${o.field}\u0000${o.factKey}`
    const g = groups.get(key)
    if (g) g.push(o)
    else groups.set(key, [o])
  }
  for (const group of groups.values()) {
    const { field, factKey } = group[0]!
    const v = corroborateField(
      field as Exclude<VerifiedField, 'existence'>,
      factKey,
      group,
      now,
      cfg,
      orgOf,
    )
    if (v) out.push(v)
  }
  return out.sort(
    (a, b) =>
      ORDER.get(a.field)! - ORDER.get(b.field)! ||
      (a.factKey < b.factKey ? -1 : a.factKey > b.factKey ? 1 : 0),
  )
}

/** Fields whose corroboration may lift a venue to `multi_source` (identity facts). */
export const IDENTITY_FIELDS: readonly VerifiedField[] = ['name', 'location', 'phone']

/**
 * The most independent families that corroborate one identity fact (name, location or
 * phone); 0 when none is corroborated. Never counts derived sources (ADR 0045).
 */
export function corroboratedIdentityFamilies(verdicts: readonly FieldVerdict[]): number {
  let best = 0
  for (const v of verdicts) {
    if (v.verdict === 'corroborated' && IDENTITY_FIELDS.includes(v.field)) {
      best = Math.max(best, v.families)
    }
  }
  return best
}
