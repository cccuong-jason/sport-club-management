import { observationInput, type VenueCandidate } from '@scm/contract'
import { sha256Hex } from '../candidates'
import type { ExtractedPage, ExtractedVenue } from '../extract/types'
import { pageToCandidates } from '../extract/to-candidates'
import { SIGNAL_CONFIDENCE } from '../signals'
import type { MapResult, StoredDocument } from '../sources/types'
import { fold } from '../text'
import { SocialDocument, type SocialItem } from './document'
import { contactPhones, filterPhones } from './pii'
import { CUES } from './vocabulary'

/*
 * Sanitised social snapshot -> venue candidates (ADR 0033). Each item is its own source
 * reference (its canonical URL) and observation date (its post time). Before the shared
 * pageToCandidates() mapping, what the extractor read passes the personal-data filter:
 * phone and Zalo numbers only where the text ties them to the venue, a website only for the
 * venue's own Page or account. Opening news ("now open", "new pitch") becomes a low-confidence
 * `open` status when the item states no closure.
 */

/** The first line that reads as an address (address word and a number), venue-owned text only. */
export function addressHint(text: string): string | null {
  for (const line of text.split('\n')) {
    if (line.length > 200 || !/\d/.test(line)) continue
    if (!CUES.address(fold(line))) continue
    // Drop a leading label ("Address:") when the label itself is the address word.
    const label = /^([^:\d]{1,15}):\s*/.exec(line)
    const value = label && CUES.address(fold(label[1]!)) ? line.slice(label[0].length) : line
    return value.replace(/^[^\p{L}\p{N}]+/u, '').trim() || null
  }
  return null
}

function filterVenue(v: ExtractedVenue, item: SocialItem): ExtractedVenue {
  const allowed = contactPhones(item.text, { venueOwned: item.venueOwned, venueName: v.name })
  return {
    ...v,
    phones: filterPhones(v.phones, allowed),
    zalo: filterPhones(v.zalo, allowed),
    website: item.venueOwned ? item.venueUrl : null,
    address: v.address ?? (item.venueOwned ? addressHint(item.text) : null),
  }
}

/** The reading after the personal-data filter. */
export function filterReading(reading: ExtractedPage, item: SocialItem): ExtractedPage {
  return { ...reading, venues: reading.venues.map((v) => filterVenue(v, item)) }
}

function withOpening(c: VenueCandidate, item: SocialItem): VenueCandidate {
  if (c.observations.some((o) => o.field === 'status')) return c
  if (!CUES.opening(fold(item.text))) return c
  const base = c.observations[0]!
  const o = observationInput.safeParse({
    ...base,
    field: 'status',
    value: 'open',
    extractorConfidence: SIGNAL_CONFIDENCE,
  })
  return o.success ? { ...c, observations: [...c.observations, o.data] } : c
}

/**
 * The identity of a post's text (ADR 0040): sha256 of the folded text with whitespace
 * collapsed. The same announcement copied into two groups has one hash, so venue truth and the
 * closure rule count it as one witness; null for an item without text.
 */
export function textEvidenceHash(text: string): string | null {
  const t = fold(text).replace(/\s+/g, ' ').trim()
  return t ? sha256Hex(t) : null
}

const withEvidence = (c: VenueCandidate, hash: string | null): VenueCandidate =>
  hash ? { ...c, observations: c.observations.map((o) => ({ ...o, evidenceHash: hash })) } : c

export function socialDocumentToCandidates(doc: StoredDocument): MapResult {
  const out: MapResult = { candidates: [], followUps: [], skipped: [] }
  let parsed: SocialDocument
  try {
    parsed = SocialDocument.parse(JSON.parse(new TextDecoder().decode(doc.bytes)))
  } catch {
    out.skipped.push('invalid_social_document')
    return out
  }
  out.skipped.push(...parsed.skipped)
  for (const item of parsed.items) {
    const itemDoc: StoredDocument = {
      ...doc,
      meta: { ...doc.meta, sourceRef: item.ref, url: item.ref, publishedAt: item.publishedAt },
    }
    const mapped = pageToCandidates(
      itemDoc,
      filterReading(item.reading, item),
      parsed.extractor,
      item.text,
    )
    out.skipped.push(...mapped.skipped)
    const hash = textEvidenceHash(item.text)
    out.candidates.push(...mapped.candidates.map((c) => withEvidence(withOpening(c, item), hash)))
  }
  return out
}
