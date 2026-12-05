import type { PriceValue, VenueCandidate } from '@scm/contract'
import { candidateBuilder } from '../candidates'
import { normalizeVnPhone } from '../normalize/phone'
import { parseOpeningHours } from '../normalize/opening-hours'
import { detectPitchTypes } from '../normalize/pitch'
import { normalizeSurface } from '../normalize/surface'
import { findPeakHours, parsePriceLine, priceDropReason, toPriceValues } from '../normalize/price'
import type { TimeRange } from '../normalize/time'
import { detectStatusSignals, strongestSignal } from '../signals'
import type { MapResult, StoredDocument } from '../sources/types'
import type { ExtractedVenue, ReadPage, VenueExtras } from './types'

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

function prices(
  v: ExtractedVenue,
  base: number,
  ctx: { peakHours: TimeRange[]; skipped: string[] },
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
    if (!line.pitchTypes.length) confidence *= 0.8
    const values = toPriceValues(line, null, ctx)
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
    for (const p of prices(v, base, { peakHours, skipped: out.skipped })) {
      b.add('price', p.value, { confidence: p.confidence })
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
    const pitchTypes = detectPitchTypes(v.pitchTypes.join(', '))
    b.add('pitch_types', pitchTypes, { confidence: base * 0.8 })
    if (v.pitchCount && v.pitchCount > 0)
      b.add('pitch_count', v.pitchCount, { confidence: base * 0.7 })
    b.add('surface', normalizeSurface(v.surface), { confidence: base * 0.6 })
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
