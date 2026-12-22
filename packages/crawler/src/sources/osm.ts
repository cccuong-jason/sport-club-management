import type { VenueSport } from '@scm/contract'
import { candidateBuilder } from '../candidates'
import { CrawlError } from '../errors'
import { normalizeVnPhone } from '../normalize/phone'
import { parseOsmOpeningHours } from '../normalize/opening-hours'
import { normalizeSurface } from '../normalize/surface'
import type { Area } from '../area'
import { sportsFrom, type OsmSport } from '../osm-extract/courts'
import { hasFootballSport, isDisused, yesNo } from '../osm-extract/tags'
import type { MapResult, RawDocument, SourceAdapter, StoredDocument } from './types'

/*
 * OpenStreetMap through the Overpass API: leisure=pitch and sports centres
 * with sport=soccer inside the area, and the named ones of the other sports
 * (ADR 0058). Free, but a shared public service: one
 * query per area, a long per-host interval, a generic User-Agent, and 429/504
 * are retried with backoff by the queue.
 */

export const OSM_EXTRACTOR = 'osm-v1'
export const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter'

type OsmElement = {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  center?: { lat: number; lon: number }
  timestamp?: string
  tags?: Record<string, string>
}

const COURT_SPORTS =
  'badminton|pickleball|tennis|basketball|volleyball|beachvolleyball|table_tennis'

export function overpassQuery(area: Area, timeoutS = 90): string {
  const { south, west, north, east } = area.bbox
  const filter = area.polygon
    ? `(poly:"${area.polygon.map(([la, ln]) => `${la} ${ln}`).join(' ')}")`
    : `(${south},${west},${north},${east})`
  const soccer = `["sport"~"(^|;)(soccer|futsal)(;|$)"]`
  const other = `["sport"~"(^|;)(${COURT_SPORTS})(;|$)"]["name"]`
  return [
    `[out:json][timeout:${timeoutS}];`,
    `(`,
    `  nwr["leisure"="pitch"]${soccer}${filter};`,
    `  nwr["leisure"="sports_centre"]${soccer}${filter};`,
    `  nwr["leisure"~"^(pitch|sports_centre)$"]${other}${filter};`,
    `);`,
    `out center meta;`,
  ].join('\n')
}

/** Drops editor identities (user, uid, changeset) before anything is stored. */
export function stripOsmPersonalData(
  json: unknown,
): { elements: OsmElement[] } & Record<string, unknown> {
  const body = (json ?? {}) as { elements?: unknown[] } & Record<string, unknown>
  const elements = (body.elements ?? []).map((e) => {
    const { user: _u, uid: _i, changeset: _c, ...rest } = e as Record<string, unknown>
    return rest as OsmElement
  })
  return { ...body, elements }
}

/** A postal address from addr:* tags, when it has at least two parts. */
export function osmAddress(tags: Record<string, string>): string | null {
  if (tags['addr:full']) return tags['addr:full']
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ')
  const parts = [
    street,
    tags['addr:subdistrict'] ?? tags['addr:quarter'],
    tags['addr:district'],
    tags['addr:city'] ?? tags['addr:province'],
  ].filter(Boolean)
  return parts.length >= 2 ? parts.join(', ') : null
}

const firstUrl = (...vals: (string | undefined)[]) =>
  vals
    .flatMap((v) => (v ? v.split(';') : []))
    .map((v) => v.trim())
    .find((v) => /^https?:\/\//.test(v)) ?? null

/**
 * Observations every OSM source reads the same way from an object's tags: address, phones,
 * website, opening hours, surface, lighting, futsal, disused, and the other sports. A venue
 * without football gets no football surface; one with both says so for each sport.
 */
export function addOsmTagObservations(
  b: ReturnType<typeof candidateBuilder>,
  tags: Record<string, string>,
  other: { football: boolean; sports: readonly OsmSport[] } = { football: true, sports: [] },
): void {
  b.add('address', osmAddress(tags), { confidence: 0.7 })
  for (const raw of (tags.phone ?? tags['contact:phone'] ?? '').split(/[;,]/)) {
    b.add('phone', raw.trim() ? normalizeVnPhone(raw) : null, { confidence: 0.7 })
  }
  b.add('website', firstUrl(tags.website, tags['contact:website'], tags['contact:facebook']), {
    confidence: 0.7,
  })
  if (tags.opening_hours) {
    b.add('opening_hours', parseOsmOpeningHours(tags.opening_hours), { confidence: 0.6 })
  }
  if (other.football) b.add('surface', normalizeSurface(tags.surface), { confidence: 0.7 })
  b.add('lighting', yesNo(tags.lit), { confidence: 0.7 })
  if (tags['sport']?.split(';').includes('futsal')) {
    b.add('pitch_types', ['5'], { confidence: 0.6 })
  }
  const offered = (sport: VenueSport) =>
    b.add('sport', { sport, attr: 'offered', value: true }, { confidence: 0.8 })
  if (other.football && other.sports.length) offered('football')
  for (const { sport, courts, surface, cover } of other.sports) {
    offered(sport)
    if (courts) b.add('sport', { sport, attr: 'courts', value: courts }, { confidence: 0.5 })
    if (surface) b.add('sport', { sport, attr: 'surface', value: surface }, { confidence: 0.7 })
    if (cover) b.add('sport', { sport, attr: 'cover', value: cover }, { confidence: 0.6 })
  }
  if (isDisused(tags)) b.add('status', 'closed', { confidence: 0.6 })
}

export function mapOverpass(doc: StoredDocument): MapResult {
  const body = stripOsmPersonalData(JSON.parse(new TextDecoder().decode(doc.bytes)))
  const out: MapResult = { candidates: [], followUps: [], skipped: [] }
  for (const el of body.elements) {
    const tags = el.tags ?? {}
    const name = tags.name ?? tags['name:vi'] ?? tags['name:en'] ?? tags.operator
    if (!name) {
      out.skipped.push('unnamed')
      continue
    }
    const sourceRef = `${el.type}/${el.id}`
    const b = candidateBuilder({
      source: 'osm',
      sourceRef,
      fetchedAt: doc.meta.fetchedAt,
      evidenceKey: doc.meta.key,
      extractor: OSM_EXTRACTOR,
      observedAt: el.timestamp ? new Date(el.timestamp).toISOString() : doc.meta.fetchedAt,
    })
    b.add('name', name, { confidence: tags.name ? 0.9 : 0.6 })
    const lat = el.lat ?? el.center?.lat
    const lng = el.lon ?? el.center?.lon
    if (lat !== undefined && lng !== undefined) {
      b.add(
        'location',
        { lat, lng, accuracyM: el.type === 'node' ? 15 : 50 },
        { confidence: el.type === 'node' ? 0.9 : 0.8 },
      )
    }
    // One element is one court or one centre: no count.
    const sports = sportsFrom(null, [tags]).map((s) => ({ ...s, courts: null }))
    const football = hasFootballSport(tags) || sports.length === 0
    addOsmTagObservations(b, tags, { football, sports })
    const { candidate, dropped } = b.build()
    for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
    if (candidate) out.candidates.push(candidate)
    else out.skipped.push('invalid_candidate')
  }
  return out
}

export function osmAdapter(opts: { overpassUrl?: string; timeoutS?: number } = {}): SourceAdapter {
  const endpoint = opts.overpassUrl ?? DEFAULT_OVERPASS_URL
  return {
    id: 'osm',
    kind: 'osm',
    granularity: 'area',
    availability: () => ({ enabled: true }),
    async discover({ http, area, now }) {
      const query = overpassQuery(area, opts.timeoutS)
      const res = await http(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        timeoutMs: ((opts.timeoutS ?? 90) + 30) * 1000,
      })
      let json: unknown
      try {
        json = JSON.parse(res.text())
      } catch {
        throw new CrawlError('upstream_invalid', true)
      }
      const clean = stripOsmPersonalData(json)
      const doc: RawDocument = {
        source: 'osm',
        sourceRef: `overpass:${area.id}`,
        url: null,
        kind: 'osm-overpass',
        contentType: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(clean)),
        httpStatus: res.status,
        fetchedAt: now().toISOString(),
        publishedAt:
          typeof clean.osm3s === 'object' && clean.osm3s
            ? (((clean.osm3s as Record<string, unknown>).timestamp_osm_base as string) ?? null)
            : null,
      }
      return { refs: [], documents: [doc] }
    },
    async fetch() {
      // Overpass returns full elements at discovery; there is nothing to fetch one by one.
      throw new CrawlError('not_supported', false)
    },
    map: (doc) => (doc.meta.kind === 'osm-overpass' ? mapOverpass(doc) : null),
  }
}
