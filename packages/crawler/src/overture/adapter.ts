import { z } from 'zod'
import { pointInPolygon, type Area } from '../area'
import { candidateBuilder } from '../candidates'
import { CrawlError } from '../errors'
import type { SourceItemLedger } from '../items'
import { detectPitchTypes } from '../normalize'
import type { SourceDefinition } from '../registry'
import type { MapResult, RawDocument, SourceAdapter, StoredDocument } from '../sources/types'
import { OverturePlace, type OvertureProvider, type PreparedPlaces } from './provider'

/*
 * Source adapter `overture` (ADR 0073): sports venues of Overture's Places, one document per
 * area and monthly release. The shape is osm_extract's (ADR 0038): the whole release is read
 * once (provider.ts), each area run diffs its ids against its previous run, and every
 * observation points at the stored document, which carries the licences and the attribution.
 */

export const OVERTURE_EXTRACTOR = 'overture-places-v1'
export const OVERTURE_KIND = 'overture-places'
const FORMAT = 'overture-area-v1'

export const OvertureSettings = z.object({
  attribution: z.string().min(1).default('Overture Maps Foundation'),
  licenceUrl: z.url().default('https://docs.overturemaps.org/attribution/'),
  /** Do not ask the catalog for a new release more often than this. */
  minCheckHours: z
    .number()
    .min(1)
    .max(24 * 30)
    .default(20),
})
export type OvertureSettings = z.infer<typeof OvertureSettings>

const AreaDocument = z.object({
  format: z.literal(FORMAT),
  sourceId: z.string(),
  areaId: z.string(),
  release: z.string(),
  version: z.string(),
  sourceUrl: z.string(),
  attribution: z.string(),
  licenceUrl: z.string(),
  places: z.array(OverturePlace),
  /** Records of the previous run that the release no longer holds. */
  notSeen: z.array(z.string()),
})
export type OvertureAreaDocument = z.infer<typeof AreaDocument>

const isProvince = (a: Area) => a.kind === 'province' || a.kind === 'city'

/** The places of an area: a province by the ward outlines, a district area by its own shape. */
export function placesForArea(places: readonly OverturePlace[], area: Area): OverturePlace[] {
  if (isProvince(area)) return places.filter((p) => p.provinceId === area.id)
  const { south, west, north, east } = area.bbox
  return places.filter((p) =>
    area.polygon
      ? pointInPolygon(p.lat, p.lng, area.polygon as [number, number][])
      : p.lat >= south && p.lat <= north && p.lng >= west && p.lng <= east,
  )
}

export function mapOvertureDocument(doc: StoredDocument): MapResult {
  const out: MapResult = { candidates: [], followUps: [], skipped: [] }
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(doc.bytes))
  } catch {
    json = null
  }
  const body = AreaDocument.safeParse(json)
  if (!body.success) {
    out.skipped.push('invalid_document')
    return out
  }
  for (const p of body.data.places) {
    const b = candidateBuilder({
      source: 'overture',
      sourceRef: p.id,
      fetchedAt: doc.meta.fetchedAt,
      evidenceKey: doc.meta.key,
      extractor: OVERTURE_EXTRACTOR,
      observedAt: body.data.version,
    })
    b.add('name', p.name, { confidence: 0.6 })
    // Pins are set by page owners and visitors; Overture states no accuracy.
    b.add('location', { lat: p.lat, lng: p.lng, accuracyM: 100 }, { confidence: 0.6 })
    b.add('address', p.address, { confidence: 0.5 })
    for (const phone of p.phones) b.add('phone', phone, { confidence: 0.6 })
    b.add('website', p.website ?? p.socialPage, { confidence: 0.5 })
    // Football alone needs no sport fact (ADR 0058).
    if (p.sports.some((s) => s !== 'football')) {
      for (const sport of p.sports) {
        b.add('sport', { sport, attr: 'offered', value: true }, { confidence: 0.6 })
      }
    }
    if (p.sports.includes('football')) {
      b.add('pitch_types', detectPitchTypes(p.name), { confidence: 0.4 })
    }
    const { candidate, dropped } = b.build()
    for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
    if (candidate) out.candidates.push(candidate)
    else out.skipped.push('invalid_candidate')
  }
  for (let i = 0; i < body.data.notSeen.length; i++) out.skipped.push('not_seen')
  return out
}

function statsOf(prepared: PreparedPlaces, area: Area, places: readonly OverturePlace[]) {
  const stats: Record<string, number> = { overture_places: places.length }
  const add = (key: string) => (stats[key] = (stats[key] ?? 0) + 1)
  for (const p of places) {
    add(`overture_kept_${p.reason}`)
    for (const s of p.sports) add(`overture_sport_${s}`)
    for (const d of new Set(p.sources.map((s) => s.dataset))) {
      add(`overture_from_${d.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`)
    }
    if (p.addressDropped) add(`overture_address_dropped_${p.addressDropped}`)
    if (p.phones.length) add('overture_with_phone')
    if (p.website) add('overture_with_website')
    if (p.socialPage) add('overture_with_social_page')
  }
  for (const [reason, n] of Object.entries(prepared.dropped[area.id] ?? {})) {
    stats[`overture_dropped_${reason}`] = n
  }
  return stats
}

export type OvertureDeps = {
  /** Null when the worker has no cache directory: the source is then not configured. */
  provider: OvertureProvider | null
  ledger: SourceItemLedger
}

export function overtureAdapter(def: SourceDefinition, deps: OvertureDeps): SourceAdapter {
  const settings = OvertureSettings.parse(def.settings)
  return {
    id: def.id,
    kind: 'overture',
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
      const places = placesForArea(prepared.places, ctx.area)
      const diff = await deps.ledger.reconcile({
        sourceId: def.id,
        areaId: ctx.area.id,
        version: prepared.version,
        runId: ctx.runId ?? 'unknown',
        now: ctx.now(),
        // A record we stopped keeping (its confidence fell) is still in the release: only
        // records that left it are "not seen".
        refs: [...places.map((p) => p.id), ...(prepared.droppedIds[ctx.area.id] ?? [])],
        commit: ctx.dryRun !== true,
      })
      if (diff.stale) throw new CrawlError('extract_outdated', false)
      const body: OvertureAreaDocument = {
        format: FORMAT,
        sourceId: def.id,
        areaId: ctx.area.id,
        release: prepared.release,
        version: prepared.version,
        sourceUrl: prepared.sourceUrl,
        attribution: settings.attribution,
        licenceUrl: settings.licenceUrl,
        places,
        notSeen: diff.notSeen,
      }
      const doc: RawDocument = {
        source: 'overture',
        sourceRef: `${def.id}:${ctx.area.id}`,
        url: prepared.sourceUrl,
        kind: OVERTURE_KIND,
        contentType: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(body)),
        httpStatus: null,
        fetchedAt: ctx.now().toISOString(),
        publishedAt: prepared.version,
      }
      return { refs: [], documents: [doc], stats: statsOf(prepared, ctx.area, places) }
    },
    async fetch() {
      // The release holds every record: there is nothing to fetch one by one.
      throw new CrawlError('not_supported', false)
    },
    map: (doc) => (doc.meta.kind === OVERTURE_KIND ? mapOvertureDocument(doc) : null),
  }
}
