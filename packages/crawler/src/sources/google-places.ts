import type { OpeningHoursValue, VenueOperatingStatus } from '@scm/contract'
import { candidateBuilder } from '../candidates'
import { CrawlError } from '../errors'
import { normalizeVnPhone } from '../normalize/phone'
import type { FetchRef, MapResult, RawDocument, SourceAdapter, StoredDocument } from './types'

/*
 * Google Places API (New): Text Search per grid cell and keyword with an
 * IDs-only field mask (the cheapest call), then Place Details per place with
 * the fields we map. Without GOOGLE_PLACES_API_KEY the adapter is disabled
 * with `source_not_configured`. The key travels in a header, never in a URL,
 * so it cannot end up in logs or snapshots.
 *
 * Terms: Google Maps Platform limits how long Places content may be stored
 * (place IDs may be kept; most other fields only for a limited time). See
 * ADR 0016 before keeping these snapshots or observations long term.
 */

export const PLACES_EXTRACTOR = 'places-v1'
const BASE = 'https://places.googleapis.com/v1'

export const DETAILS_FIELDS = [
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'websiteUri',
  'regularOpeningHours',
  'businessStatus',
  'userRatingCount',
  'reviews',
  'googleMapsUri',
  'types',
].join(',')

const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/
/** Pages per (cell, keyword); Text Search gives at most 3 pages of 20. */
const MAX_SEARCH_PAGES = 3

type PlacesTime = { day?: number; hour?: number; minute?: number }
export type PlaceDetails = {
  id: string
  displayName?: { text?: string; languageCode?: string }
  formattedAddress?: string
  location?: { latitude: number; longitude: number }
  nationalPhoneNumber?: string
  internationalPhoneNumber?: string
  websiteUri?: string
  regularOpeningHours?: { periods?: { open?: PlacesTime; close?: PlacesTime }[] }
  businessStatus?: 'OPERATIONAL' | 'CLOSED_TEMPORARILY' | 'CLOSED_PERMANENTLY' | string
  userRatingCount?: number
  /** Kept as publish times and ratings only; author names and texts are dropped. */
  reviews?: { publishTime?: string; rating?: number }[]
  googleMapsUri?: string
  types?: string[]
}

/** Keeps only what we map; drops review authors, texts and photos (personal data). */
export function sanitizePlaceDetails(json: unknown): PlaceDetails {
  const p = (json ?? {}) as Record<string, unknown> & PlaceDetails
  if (typeof p.id !== 'string') throw new CrawlError('upstream_invalid', false)
  return {
    id: p.id,
    displayName: p.displayName,
    formattedAddress: p.formattedAddress,
    location: p.location,
    nationalPhoneNumber: p.nationalPhoneNumber,
    internationalPhoneNumber: p.internationalPhoneNumber,
    websiteUri: p.websiteUri,
    regularOpeningHours: p.regularOpeningHours?.periods
      ? { periods: p.regularOpeningHours.periods }
      : undefined,
    businessStatus: p.businessStatus,
    userRatingCount: p.userRatingCount,
    reviews: (p.reviews ?? []).map((r) => ({ publishTime: r.publishTime, rating: r.rating })),
    googleMapsUri: p.googleMapsUri,
    types: p.types,
  }
}

const hhmm = (t: PlacesTime | undefined) =>
  `${String(t?.hour ?? 0).padStart(2, '0')}:${String(t?.minute ?? 0).padStart(2, '0')}`

export function placesOpeningHours(
  periods: { open?: PlacesTime; close?: PlacesTime }[] | undefined,
): OpeningHoursValue | null {
  if (!periods?.length) return null
  // A single period that opens Sunday 00:00 and never closes means open 24/7.
  if (periods.length === 1 && !periods[0]!.close) {
    return [{ days: [0, 1, 2, 3, 4, 5, 6], open: '00:00', close: '24:00' }]
  }
  const byHours = new Map<string, Set<number>>()
  for (const p of periods) {
    if (p.open?.day === undefined) continue
    const open = hhmm(p.open)
    // Closing on a later day (after midnight) is cut at 24:00: the contract has no overnight slot.
    const close = !p.close || p.close.day !== p.open.day ? '24:00' : hhmm(p.close)
    const k = `${open}-${close === '00:00' ? '24:00' : close}`
    const days = byHours.get(k) ?? new Set<number>()
    days.add(p.open.day)
    byHours.set(k, days)
  }
  const out = [...byHours].map(([k, days]) => {
    const [open, close] = k.split('-') as [string, string]
    return { days: [...days].sort((a, b) => a - b), open, close }
  })
  return out.length ? out : null
}

const STATUS: Record<string, { status: VenueOperatingStatus; confidence: number }> = {
  OPERATIONAL: { status: 'open', confidence: 0.8 },
  CLOSED_TEMPORARILY: { status: 'temporarily_closed', confidence: 0.8 },
  CLOSED_PERMANENTLY: { status: 'closed', confidence: 0.9 },
}

const SOCIAL = /(^|\.)(facebook\.com|fb\.com|tiktok\.com|instagram\.com|zalo\.me)$/i
const DAY_MS = 86_400_000

export function mapPlaceDetails(doc: StoredDocument): MapResult {
  const p = sanitizePlaceDetails(JSON.parse(new TextDecoder().decode(doc.bytes)))
  const out: MapResult = { candidates: [], followUps: [], skipped: [] }
  const fetchedAt = doc.meta.fetchedAt
  const b = candidateBuilder({
    source: 'google_places',
    sourceRef: p.id,
    fetchedAt,
    evidenceKey: doc.meta.key,
    extractor: PLACES_EXTRACTOR,
    observedAt: fetchedAt,
  })
  b.add('name', p.displayName?.text, { confidence: 0.9 })
  b.add('address', p.formattedAddress, { confidence: 0.8 })
  if (p.location) {
    b.add(
      'location',
      { lat: p.location.latitude, lng: p.location.longitude, accuracyM: null },
      { confidence: 0.85 },
    )
  }
  const phone = normalizeVnPhone(p.internationalPhoneNumber ?? p.nationalPhoneNumber ?? '')
  b.add('phone', phone, { confidence: 0.8 })
  b.add('website', p.websiteUri, { confidence: 0.8 })
  b.add('opening_hours', placesOpeningHours(p.regularOpeningHours?.periods), { confidence: 0.7 })
  const status = p.businessStatus ? STATUS[p.businessStatus] : undefined
  if (status) b.add('status', status.status, { confidence: status.confidence })

  // Rating recency: a recent review says the venue was in business then.
  const newest = (p.reviews ?? [])
    .map((r) => (r.publishTime ? Date.parse(r.publishTime) : NaN))
    .filter((t) => Number.isFinite(t))
    .sort((a, b2) => b2 - a)[0]
  if (newest !== undefined && p.businessStatus !== 'CLOSED_PERMANENTLY') {
    const ageDays = (Date.parse(fetchedAt) - newest) / DAY_MS
    const confidence = ageDays <= 90 ? 0.5 : ageDays <= 365 ? 0.3 : 0
    if (confidence > 0) {
      b.add('status', 'open', { confidence, observedAt: new Date(newest).toISOString() })
    }
  }

  const { candidate, dropped } = b.build()
  for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
  if (candidate) out.candidates.push(candidate)
  else out.skipped.push('invalid_candidate')

  if (p.websiteUri) {
    try {
      const u = new URL(p.websiteUri)
      if (!SOCIAL.test(u.hostname)) {
        out.followUps.push({ source: 'web_page', ref: u.toString(), url: u.toString() })
      }
    } catch {
      // not a URL; ignored
    }
  }
  return out
}

export function googlePlacesAdapter(opts: {
  apiKey: string | undefined
  languageCode?: string
  regionCode?: string
}): SourceAdapter {
  const headers = (mask: string): Record<string, string> => ({
    'content-type': 'application/json',
    'x-goog-api-key': opts.apiKey ?? '',
    'x-goog-fieldmask': mask,
  })
  const languageCode = opts.languageCode ?? 'vi'
  const regionCode = opts.regionCode ?? 'VN'
  const requireKey = () => {
    if (!opts.apiKey) throw new CrawlError('source_not_configured', false)
  }
  return {
    id: 'google_places',
    kind: 'google_places',
    granularity: 'cell',
    availability: () =>
      opts.apiKey ? { enabled: true } : { enabled: false, code: 'source_not_configured' },
    async discover({ http, cell, keywords }) {
      requireKey()
      if (!cell) throw new CrawlError('cell_required', false)
      const ids = new Set<string>()
      for (const textQuery of keywords) {
        let pageToken: string | undefined
        for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
          const res = await http(`${BASE}/places:searchText`, {
            method: 'POST',
            headers: headers('places.id,nextPageToken'),
            body: JSON.stringify({
              textQuery,
              languageCode,
              regionCode,
              pageSize: 20,
              pageToken,
              locationRestriction: {
                rectangle: {
                  low: { latitude: cell.bbox.south, longitude: cell.bbox.west },
                  high: { latitude: cell.bbox.north, longitude: cell.bbox.east },
                },
              },
            }),
          })
          const body = JSON.parse(res.text()) as {
            places?: { id?: string }[]
            nextPageToken?: string
          }
          for (const p of body.places ?? []) if (p.id && PLACE_ID.test(p.id)) ids.add(p.id)
          pageToken = body.nextPageToken
          if (!pageToken) break
        }
      }
      const refs: FetchRef[] = [...ids].map((id) => ({ source: 'google_places', ref: id }))
      return { refs, documents: [] }
    },
    async fetch(ref, { http, now }) {
      requireKey()
      if (!PLACE_ID.test(ref.ref)) throw new CrawlError('invalid_ref', false)
      const res = await http(
        `${BASE}/places/${ref.ref}?languageCode=${languageCode}&regionCode=${regionCode}`,
        { headers: headers(DETAILS_FIELDS) },
      )
      const clean = sanitizePlaceDetails(JSON.parse(res.text()))
      const doc: RawDocument = {
        source: 'google_places',
        sourceRef: clean.id,
        url: clean.googleMapsUri ?? null,
        kind: 'places-details',
        contentType: 'application/json',
        bytes: new TextEncoder().encode(JSON.stringify(clean)),
        httpStatus: res.status,
        fetchedAt: now().toISOString(),
        publishedAt: null,
      }
      return doc
    },
    map: (doc) => (doc.meta.kind === 'places-details' ? mapPlaceDetails(doc) : null),
  }
}
