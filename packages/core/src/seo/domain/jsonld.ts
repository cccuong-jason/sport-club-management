import type { FactTrust, ObservationField } from '@scm/contract'
import type { SeoPageRules } from './config'
import { passesJsonLdBar } from './trust'

/*
 * schema.org JSON-LD (ADR 0043). Only facts that pass the trust bar are stated; an
 * unverified price is never stated, and a generated label is not a name (the web passes the
 * rendered label when it wants one). Values are plain JSON for <script type="application/ld+json">.
 */

export type JsonLd = Record<string, unknown>

export type JsonLdFact = {
  field: ObservationField
  key: string | null
  value: unknown
  trust: FactTrust
  confidence: number
}

export type VenueJsonLdInput = {
  /** Absolute canonical URL of the page. */
  url: string
  /** The venue's real name, or the rendered label; null leaves `name` out. */
  name: string | null
  alternativeNames: readonly string[]
  facts: readonly JsonLdFact[]
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })

/** Venue page: a SportsActivityLocation with the facts that pass the bar. */
export function buildVenueJsonLd(i: VenueJsonLdInput, rules: SeoPageRules): JsonLd {
  const ok = i.facts.filter((f) => passesJsonLdBar(f.field, f.trust, f.confidence, rules))
  const first = (field: ObservationField) => ok.find((f) => f.field === field)?.value
  const out: JsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SportsActivityLocation',
    '@id': `${i.url}#venue`,
    url: i.url,
  }
  if (i.name) out.name = i.name
  if (i.name && i.alternativeNames.length > 0) out.alternateName = [...i.alternativeNames]

  const address = first('address')
  if (typeof address === 'string' && address.trim()) {
    out.address = { '@type': 'PostalAddress', streetAddress: address.trim(), addressCountry: 'VN' }
  }
  const loc = first('location') as { lat?: unknown; lng?: unknown } | undefined
  if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
    out.geo = { '@type': 'GeoCoordinates', latitude: loc.lat, longitude: loc.lng }
  }
  const phone = first('phone')
  if (typeof phone === 'string') out.telephone = phone
  const website = first('website')
  if (typeof website === 'string' && /^https?:\/\//.test(website)) out.sameAs = [website]

  const hours = first('opening_hours')
  if (Array.isArray(hours) && hours.length > 0) {
    out.openingHoursSpecification = hours.flatMap((h: unknown) => {
      const s = h as { days?: unknown; open?: unknown; close?: unknown }
      if (!Array.isArray(s.days) || typeof s.open !== 'string' || typeof s.close !== 'string')
        return []
      return [
        {
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: s.days
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
            .map((d) => DAYS[d]),
          opens: s.open,
          closes: s.close === '24:00' ? '23:59' : s.close,
        },
      ]
    })
  }

  const prices = ok
    .filter((f) => f.field === 'price')
    .map((f) => f.value as { amountVnd?: unknown; unit?: unknown })
    .filter((p) => typeof p.amountVnd === 'number' && p.unit === 'hour')
    .map((p) => p.amountVnd as number)
  if (prices.length > 0) {
    const lo = Math.min(...prices)
    const hi = Math.max(...prices)
    out.priceRange = lo === hi ? vnd.format(lo) : `${vnd.format(lo)} - ${vnd.format(hi)}`
  }
  return out
}

export type AreaJsonLdInput = {
  url: string
  /** Rendered area name; null leaves `name` out (provinces are message keys). */
  name: string | null
  centroid: { lat: number; lng: number } | null
  totalVenues: number
  /** Absolute URLs of the indexable venues listed on this page, in page order. */
  venueUrls: readonly string[]
  /** Position of the first listed venue (page offset + 1). */
  firstPosition: number
}

/** Area page: a CollectionPage about a Place, whose main entity lists the venues on the page. */
export function buildAreaJsonLd(i: AreaJsonLdInput): JsonLd {
  const place: JsonLd = {
    '@type': 'Place',
    address: { '@type': 'PostalAddress', addressCountry: 'VN' },
  }
  if (i.name) place.name = i.name
  if (i.centroid) {
    place.geo = { '@type': 'GeoCoordinates', latitude: i.centroid.lat, longitude: i.centroid.lng }
  }
  const out: JsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${i.url}#page`,
    url: i.url,
    about: place,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: i.totalVenues,
      itemListElement: i.venueUrls.map((url, n) => ({
        '@type': 'ListItem',
        position: i.firstPosition + n,
        url,
      })),
    },
  }
  if (i.name) out.name = i.name
  return out
}

/** BreadcrumbList from rendered names (the web renders province names from messages). */
export function buildBreadcrumbJsonLd(items: readonly { name: string; url: string }[]): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, n) => ({
      '@type': 'ListItem',
      position: n + 1,
      name: it.name,
      item: it.url,
    })),
  }
}
