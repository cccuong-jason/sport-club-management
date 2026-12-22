import { GeneratedNameLabel } from '@scm/contract'
import { z } from 'zod'
import type { Area } from '../area'
import { candidateBuilder } from '../candidates'
import { CrawlError } from '../errors'
import type { SourceItemLedger } from '../items'
import { parseAddress } from '../normalize/address'
import type { SourceDefinition } from '../registry'
import { addOsmTagObservations, osmAddress } from '../sources/osm'
import type { MapResult, RawDocument, SourceAdapter, StoredDocument } from '../sources/types'
import { boxRadiusM } from './geometry'
import type { ExtractVenue } from './cluster'
import type { ExtractProvider, PreparedExtract } from './extract'
import { venuesForArea } from './select'

/*
 * Source adapter `osm_extract` (ADR 0038): OpenStreetMap from a downloaded extract instead of
 * Overpass. One discovery per area reads the prepared extract (downloaded and parsed at most
 * once per extract version, see extract.ts), keeps the venues of the area, diffs them against
 * the previous run of the area (items.ts) and stores one document: the venues, the refs no
 * longer in the extract, the extract's identity and the ODbL attribution. Every candidate
 * observation points at that document as its evidence, so the licence and attribution travel
 * with each observation.
 *
 * Unnamed venues (ADR 0040) are emitted too, under a generated label instead of a name: the
 * nearest named road, else landmark (anchors.ts), else the ward or district of its own address
 * tags, else the nearest named village or quarter, else the area itself. The label is a
 * message key with the place as its parameter; the client renders it. It is never a name
 * observation, so a real name from any source wins and entity resolution never reads it.
 */

export const OSM_EXTRACT_EXTRACTOR = 'osm-extract-v1'
export const OSM_EXTRACT_KIND = 'osm-extract'
const FORMAT = 'osm-extract-area-v1'

export const OsmExtractSettings = z.object({
  licence: z.string().min(1).default('ODbL-1.0'),
  attribution: z.string().min(1).default('© OpenStreetMap contributors'),
  licenceUrl: z.url().default('https://opendatacommons.org/licenses/odbl/1-0/'),
  /** Do not ask the server for a new checksum more often than this. */
  minCheckHours: z
    .number()
    .min(1)
    .max(24 * 30)
    .default(20),
  joinDistanceM: z.number().min(0).max(200).default(30),
})
export type OsmExtractSettings = z.infer<typeof OsmExtractSettings>

/** The stored document of one area run. */
export type ExtractAreaDocument = {
  format: typeof FORMAT
  sourceId: string
  areaId: string
  licence: string
  attribution: string
  licenceUrl: string
  extract: {
    version: string
    md5: string
    sourceUrl: string
    sequence: number | null
    writingProgram: string | null
  }
  /** Unnamed venues carry the label they were emitted with (ADR 0040). */
  venues: (ExtractVenue & { label?: GeneratedNameLabel | null })[]
  /** Items of the previous run of this area that the extract no longer holds. */
  notSeen: string[]
  firstSeen: number
  seenAgain: number
}

/**
 * The generated label of an unnamed venue (ADR 0040), from the most specific named thing
 * around it: road, landmark, the ward or district of its address tags, locality, the area.
 */
export function generatedLabel(
  v: Pick<ExtractVenue, 'tags' | 'anchors'>,
  area: Pick<Area, 'name'>,
): GeneratedNameLabel | null {
  const label = (key: GeneratedNameLabel['key'], place: string | null | undefined) => {
    const parsed = GeneratedNameLabel.safeParse({ key, params: { place: place?.trim() ?? '' } })
    return parsed.success ? parsed.data : null
  }
  const a = v.anchors ?? null
  if (a?.street) return label('nearStreet', a.street.name)
  if (a?.landmark) return label('nearLandmark', a.landmark.name)
  const address = osmAddress(v.tags)
  const parsed = address ? parseAddress(address) : null
  const own = parsed?.ward ?? parsed?.district ?? v.tags['addr:subdistrict'] ?? null
  if (own) return label('inLocality', own)
  if (a?.locality) return label('inLocality', a.locality.name)
  return label('inLocality', area.name)
}

export function areaDocument(
  def: Pick<SourceDefinition, 'id'>,
  settings: OsmExtractSettings,
  prepared: PreparedExtract,
  area: Area,
  venues: ExtractVenue[],
  diff: { notSeen: string[]; firstSeen: number; seenAgain: number },
): ExtractAreaDocument {
  return {
    format: FORMAT,
    sourceId: def.id,
    areaId: area.id,
    licence: settings.licence,
    attribution: settings.attribution,
    licenceUrl: settings.licenceUrl,
    extract: {
      version: prepared.version,
      md5: prepared.md5,
      sourceUrl: prepared.sourceUrl,
      sequence: prepared.header.sequence,
      writingProgram: prepared.header.writingProgram,
    },
    venues: venues.map((v) => (v.name ? v : { ...v, label: generatedLabel(v, area) })),
    notSeen: diff.notSeen,
    firstSeen: diff.firstSeen,
    seenAgain: diff.seenAgain,
  }
}

/** Candidates from an area document; unnamed venues, merged pitches and missed items are counted. */
export function mapExtractDocument(doc: StoredDocument): MapResult {
  const out: MapResult = { candidates: [], followUps: [], skipped: [] }
  let body: ExtractAreaDocument
  try {
    body = JSON.parse(new TextDecoder().decode(doc.bytes)) as ExtractAreaDocument
  } catch {
    out.skipped.push('invalid_document')
    return out
  }
  if (body?.format !== FORMAT || !Array.isArray(body.venues)) {
    out.skipped.push('invalid_document')
    return out
  }
  for (const v of body.venues) {
    // Pitches drawn separately but read as one venue.
    for (let i = v.centre ? 0 : 1; i < v.members.length; i++) out.skipped.push('pitch_merged')
    const label = v.name ? null : GeneratedNameLabel.safeParse(v.label).data
    if (!v.name && !label) {
      // A document written before ADR 0040, or a venue nothing named lies near.
      out.skipped.push('unnamed')
      continue
    }
    const b = candidateBuilder({
      source: 'osm',
      sourceRef: v.ref,
      fetchedAt: doc.meta.fetchedAt,
      evidenceKey: doc.meta.key,
      extractor: OSM_EXTRACT_EXTRACTOR,
      // The extract says the venue is there as of its own date (an object nobody edited for
      // years is still there); the object's last edit is older and would age it out.
      observedAt: body.extract.version,
      nameLabel: label,
    })
    if (v.name) b.add('name', v.name, { confidence: v.tags.name ? 0.9 : 0.6 })
    const areaMapped = v.geometry.areaM2 !== null
    b.add(
      'location',
      {
        lat: v.geometry.lat,
        lng: v.geometry.lng,
        accuracyM: areaMapped ? Math.max(15, Math.round(boxRadiusM(v.geometry.bbox))) : 15,
      },
      { confidence: areaMapped ? 0.85 : 0.9 },
    )
    addOsmTagObservations(b, v.tags, { football: v.football !== false, sports: v.sports ?? [] })
    if (v.members.length > 0) b.add('pitch_count', v.members.length, { confidence: 0.5 })
    b.add('pitch_types', v.pitchTypes, { confidence: 0.4 })
    if (v.disused) b.add('status', 'closed', { confidence: 0.6 })
    const { candidate, dropped } = b.build()
    for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
    if (candidate) out.candidates.push(candidate)
    else out.skipped.push('invalid_candidate')
  }
  for (let i = 0; i < (body.notSeen?.length ?? 0); i++) out.skipped.push('not_seen')
  return out
}

export type OsmExtractDeps = {
  /** Null when the worker has no cache directory: the source is then not configured. */
  provider: ExtractProvider | null
  ledger: SourceItemLedger
  areas: readonly Area[]
}

export function osmExtractAdapter(def: SourceDefinition, deps: OsmExtractDeps): SourceAdapter {
  const settings = OsmExtractSettings.parse(def.settings)
  return {
    id: def.id,
    kind: 'osm',
    granularity: 'area',
    availability: () =>
      !def.enabled
        ? { enabled: false, code: 'source_disabled' }
        : deps.provider
          ? { enabled: true }
          : { enabled: false, code: 'source_not_configured' },
    async discover(ctx) {
      if (!deps.provider) throw new CrawlError('source_not_configured', false)
      const prepared = await deps.provider.prepare()
      const venues = venuesForArea(prepared.venues, ctx.area, deps.areas)
      const diff = await deps.ledger.reconcile({
        sourceId: def.id,
        areaId: ctx.area.id,
        version: prepared.version,
        runId: ctx.runId ?? 'unknown',
        now: ctx.now(),
        refs: venues.map((v) => v.ref),
        commit: ctx.dryRun !== true,
      })
      // A worker with an older cached extract than the last run used: nothing to say.
      if (diff.stale) throw new CrawlError('extract_outdated', false)
      const body = areaDocument(def, settings, prepared, ctx.area, venues, {
        notSeen: diff.notSeen,
        firstSeen: diff.firstSeen.length,
        seenAgain: diff.seenAgain.length,
      })
      const doc: RawDocument = {
        source: 'osm',
        sourceRef: `${def.id}:${ctx.area.id}`,
        url: prepared.sourceUrl,
        kind: OSM_EXTRACT_KIND,
        contentType: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(body)),
        httpStatus: null,
        fetchedAt: ctx.now().toISOString(),
        publishedAt: prepared.version,
      }
      const named = venues.filter((v) => v.name !== null).length
      const labelled = body.venues.filter((v) => v.label)
      const stats = {
        osm_venues: venues.length,
        osm_named_venues: named,
        // Unnamed venues emitted under a generated label, by what the label points at.
        osm_generated_names: labelled.length,
        osm_generated_near_street: labelled.filter((v) => v.label!.key === 'nearStreet').length,
        osm_generated_near_landmark: labelled.filter((v) => v.label!.key === 'nearLandmark').length,
        osm_generated_in_locality: labelled.filter((v) => v.label!.key === 'inLocality').length,
        osm_court_venues: venues.filter((v) => v.football === false).length,
        osm_pitches: venues.reduce((n, v) => n + v.members.length, 0),
        osm_first_seen: diff.firstSeen.length,
        osm_seen_again: diff.seenAgain.length,
      }
      return { refs: [], documents: [doc], stats }
    },
    async fetch() {
      // The extract holds every object: there is nothing to fetch one by one.
      throw new CrawlError('not_supported', false)
    },
    map: (doc) => (doc.meta.kind === OSM_EXTRACT_KIND ? mapExtractDocument(doc) : null),
  }
}
