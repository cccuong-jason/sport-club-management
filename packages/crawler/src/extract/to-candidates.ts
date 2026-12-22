import type { PriceValue, VenueCandidate, VenueSport } from '@scm/contract'
import { candidateBuilder } from '../candidates'
import { normalizeVnPhone } from '../normalize/phone'
import { parseOpeningHours } from '../normalize/opening-hours'
import { detectPitchTypes } from '../normalize/pitch'
import {
  detectSports,
  normalizeCourtSurface,
  normalizeCover,
  priceTermReason,
} from '../normalize/sport'
import { normalizeSurface } from '../normalize/surface'
import { findPeakHours, parsePriceLine, priceDropReason, toPriceValues } from '../normalize/price'
import type { TimeRange } from '../normalize/time'
import { hasOnlySamplePhones, isDemoName } from './placeholder'
import { detectStatusSignals, strongestSignal } from '../signals'
import type { MapResult, StoredDocument } from '../sources/types'
import type { ExtractedVenue, ReadPage, SportFacts, VenueExtras } from './types'

const DAY_MS = 86_400_000

/** A YYYY-MM-DD the page states, as an ISO timestamp, if plausible (not in the future). */
export function postDateIso(postDate: string | null, fetchedAt: string): string | null {
  if (!postDate || !/^\d{4}-\d{2}-\d{2}$/.test(postDate)) return null
  const t = Date.parse(`${postDate}T00:00:00+07:00`)
  if (!Number.isFinite(t) || t > Date.parse(fetchedAt) + DAY_MS || t < Date.UTC(2000, 0, 1)) {
    return null
  }
  return new Date(t).toISOString()
}

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)

function zaloNumber(raw: string): string | null {
  const m = /zalo\.me\/(\+?\d[\d\s.-]{7,})/i.exec(raw)
  return normalizeVnPhone(m ? m[1]! : raw)
}

type PriceRow = SportFacts['prices'][number]
type PriceContext = { peakHours: TimeRange[]; skipped: string[] }

function prices(
  v: { prices: PriceRow[] },
  base: number,
  ctx: PriceContext,
  /** The sport of the rows; absent: football, as before sports existed. */
  sport: VenueSport = 'football',
): { value: PriceValue; confidence: number }[] {
  const out: { value: PriceValue; confidence: number }[] = []
  const seen = new Set<string>()
  for (const p of v.prices) {
    const line =
      parsePriceLine([p.pitch, p.days, p.time, p.amount].filter(Boolean).join(' ')) ??
      parsePriceLine(p.text)
    if (!line) continue
    let confidence = base * 0.8
    if (line.amount.implicitThousands) confidence *= 0.7
    if (!line.hasTime) confidence *= 0.8
    if (sport === 'football' && !line.pitchTypes.length) confidence *= 0.8
    const values =
      sport === 'football'
        ? toPriceValues(line, null, ctx)
        : toPriceValues({ ...line, pitchTypes: [] }, null, ctx).map((x) => ({ ...x, sport }))
    if (values.length === 0) {
      const reason = priceDropReason(line, null, ctx)
      if (reason) ctx.skipped.push(reason)
    }
    for (const value of values) {
      const k = JSON.stringify(value)
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ value, confidence })
    }
  }
  return out
}

/**
 * The sports of a venue with their facts, by id: rows of an unknown sport are dropped, and the
 * venue's own price rows go to the sport they name, or to its only sport. Null when the reader
 * knows football only (`sports` absent).
 */
function sportsById(
  v: ExtractedVenue & VenueExtras,
  skipped: string[],
): Map<VenueSport, SportFacts[]> | null {
  if (!v.sports) return null
  const out = new Map<VenueSport, SportFacts[]>()
  const add = (sport: VenueSport, f: SportFacts) => out.set(sport, [...(out.get(sport) ?? []), f])
  for (const f of v.sports) {
    const [sport, second] = detectSports(f.sport)
    if (!sport) skipped.push('sport_unsupported')
    else if (second) skipped.push('sport_ambiguous')
    else add(sport, f)
  }
  if (out.size === 0) return out
  for (const p of v.prices) {
    const named = detectSports(p.text)
    const sport = named.length ? named : [...out.keys()]
    if (sport.length !== 1 || !out.has(sport[0]!)) {
      skipped.push('price_sport_unknown')
      continue
    }
    add(sport[0]!, {
      sport: sport[0]!,
      courts: null,
      surface: null,
      cover: null,
      hours: null,
      pitchSizes: [],
      prices: [p],
    })
  }
  return out
}

/** Drops the rows that are not a court's price for anyone who walks in. */
function walkInRows(rows: PriceRow[], skipped: string[]): PriceRow[] {
  return rows.filter((p) => {
    const reason = priceTermReason([p.terms, p.amount, p.text].filter(Boolean).join(' '))
    if (reason) skipped.push(reason)
    return !reason
  })
}

type Builder = ReturnType<typeof candidateBuilder>

function addSport(
  b: Builder,
  sport: VenueSport,
  facts: SportFacts[],
  base: number,
  ctx: PriceContext,
) {
  const confidence = (share: number) => ({ confidence: base * share })
  b.add('sport', { sport, attr: 'offered', value: true }, confidence(0.8))
  const rows = walkInRows(
    facts.flatMap((f) => f.prices),
    ctx.skipped,
  )
  for (const p of prices({ prices: rows }, base, ctx, sport)) {
    b.add('price', p.value, { confidence: p.confidence })
  }
  // Football keeps the pitch fields every reader already knows.
  if (sport === 'football') {
    const sizes = detectPitchTypes(facts.flatMap((f) => f.pitchSizes).join(', '))
    b.add('pitch_types', sizes, confidence(0.8))
  }
  for (const f of facts) {
    if (f.courts !== null && f.courts > 0) {
      if (sport === 'football') b.add('pitch_count', f.courts, confidence(0.7))
      else b.add('sport', { sport, attr: 'courts', value: f.courts }, confidence(0.7))
    }
    if (sport === 'football') {
      b.add('surface', normalizeSurface(f.surface), confidence(0.6))
    } else {
      const surface = normalizeCourtSurface(f.surface, sport)
      if (surface) b.add('sport', { sport, attr: 'surface', value: surface }, confidence(0.6))
    }
    const cover = normalizeCover(f.cover)
    if (cover) b.add('sport', { sport, attr: 'cover', value: cover }, confidence(0.6))
    const hours = f.hours ? parseOpeningHours(f.hours) : null
    if (hours?.length) b.add('sport', { sport, attr: 'hours', value: hours }, confidence(0.7))
  }
}

/**
 * Turns what an extractor read from a page into contract candidates, via the
 * normalizers. Status signals are detected on the notice the extractor copied
 * and, for single-venue pages, on the whole page text.
 */
export function pageToCandidates(
  doc: StoredDocument,
  page: ReadPage,
  extractorId: string,
  pageText: string,
): MapResult {
  const out: MapResult = { candidates: [], followUps: [], skipped: [] }
  if (!page.isVenuePage || page.venues.length === 0) {
    out.skipped.push('not_a_venue_page')
    return out
  }
  const fetchedAt = doc.meta.fetchedAt
  const observedAt = postDateIso(page.postDate, fetchedAt) ?? doc.meta.publishedAt ?? fetchedAt
  const single = page.venues.length === 1
  const peakHours = findPeakHours(pageText)

  for (const v of page.venues) {
    const base = Math.min(1, Math.max(0, v.confidence))
    if (base < 0.2) {
      out.skipped.push('low_confidence')
      continue
    }
    const bySport = sportsById(v, out.skipped)
    if (bySport?.size === 0) {
      out.skipped.push('no_supported_sport')
      continue
    }
    // Sample numbers decide only for readers that know every sport: the booking platforms
    // that list demo entries came with them (ADR 0058).
    if (isDemoName(v.name) || (bySport && hasOnlySamplePhones(v.phones))) {
      out.skipped.push('placeholder_venue')
      continue
    }
    const sourceRef = single ? doc.meta.sourceRef : `${doc.meta.sourceRef}#${slug(v.name)}`
    const b = candidateBuilder({
      source: doc.meta.source,
      sourceRef,
      fetchedAt,
      evidenceKey: doc.meta.key,
      extractor: extractorId,
      observedAt,
    })
    b.add('name', v.name.trim() || null, { confidence: base })
    b.add('address', v.address?.trim() || null, { confidence: base * 0.8 })
    for (const raw of v.phones) b.add('phone', normalizeVnPhone(raw), { confidence: base * 0.9 })
    for (const raw of v.zalo) b.add('zalo', zaloNumber(raw), { confidence: base * 0.8 })
    if (v.website && /^https?:\/\//.test(v.website)) {
      b.add('website', v.website, { confidence: base * 0.7 })
    }
    const priceContext = { peakHours, skipped: out.skipped }
    if (bySport) {
      for (const [sport, facts] of bySport) addSport(b, sport, facts, base, priceContext)
    } else {
      for (const p of prices(v, base, priceContext)) {
        b.add('price', p.value, { confidence: p.confidence })
      }
    }
    const extras = v as VenueExtras
    if (extras.location) {
      b.add(
        'location',
        { lat: extras.location.lat, lng: extras.location.lng, accuracyM: null },
        { confidence: base * 0.8 },
      )
    }
    for (const url of extras.photos ?? []) b.add('photo', url, { confidence: base * 0.6 })
    if (v.openingHours) {
      b.add('opening_hours', parseOpeningHours(v.openingHours), { confidence: base * 0.7 })
    }
    if (!bySport || bySport.has('football')) {
      const pitchTypes = detectPitchTypes(v.pitchTypes.join(', '))
      b.add('pitch_types', pitchTypes, { confidence: base * 0.8 })
      if (v.pitchCount && v.pitchCount > 0)
        b.add('pitch_count', v.pitchCount, { confidence: base * 0.7 })
      b.add('surface', normalizeSurface(v.surface), { confidence: base * 0.6 })
    }
    b.add('lighting', v.lighting, { confidence: base * 0.6 })
    b.add('parking', v.parking, { confidence: base * 0.6 })

    const signals = detectStatusSignals(v.statusNotice ?? '')
    if (single) signals.push(...detectStatusSignals(pageText))
    const signal = strongestSignal(signals)
    if (signal) b.add('status', signal.status, { confidence: signal.confidence })

    const { candidate, dropped } = b.build()
    for (let i = 0; i < dropped; i++) out.skipped.push('invalid_observation')
    if (candidate) out.candidates.push(candidate)
    else out.skipped.push('invalid_candidate')
  }
  return out
}

export type { VenueCandidate }
