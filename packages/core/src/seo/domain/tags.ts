import type { DomainEventParamsOf } from '@scm/contract'
import { areaPath, SEO_LOCALES, venuePath } from './paths'

/*
 * Cache tags of SEO pages and what an event invalidates (ADR 0043). Page components fetch
 * under these tags; the seo_revalidate consumer sends them to the web's revalidate route.
 */

export const SITEMAP_TAG = 'sitemap'
export const venueTag = (venueId: string) => `venue:${venueId}`
export const areaTag = (provinceId: string, wardSlug?: string | null) =>
  wardSlug ? `area:${provinceId}:${wardSlug}` : `area:${provinceId}`

type Area = { provinceId: string; wardSlug: string | null }

/** Tags of a venue page: the venue, and the areas it is listed in. */
export function venuePageTags(venueId: string, areas: readonly Area[]): string[] {
  return dedupe([venueTag(venueId), ...areas.flatMap(areaTags)])
}

/** A ward page also shows province numbers, and the province lists the ward: tag both. */
export const areaTags = (a: Area): string[] =>
  a.wardSlug ? [areaTag(a.provinceId), areaTag(a.provinceId, a.wardSlug)] : [areaTag(a.provinceId)]

export type SeoEvent =
  | { code: 'venue.page_changed'; params: DomainEventParamsOf<'venue.page_changed'> }
  | { code: 'venue.merged'; params: DomainEventParamsOf<'venue.merged'> }

export type Revalidation = { tags: string[]; paths: string[] }

/**
 * Tags and paths a batch of events invalidates, deduplicated and sorted. Paths cover pages
 * cached under a slug that changed hands (the old slug now redirects): the old and the new
 * venue path in every locale. Every event touches the sitemaps.
 */
export function revalidationFor(events: readonly SeoEvent[]): Revalidation {
  const tags: string[] = []
  const paths: string[] = []
  const venuePaths = (slug: string) => SEO_LOCALES.map((l) => venuePath(l, slug))
  for (const e of events) {
    if (e.code === 'venue.page_changed') {
      const p = e.params
      tags.push(...venuePageTags(p.venueId, p.areas))
      if (p.previousSlug && p.previousSlug !== p.slug) {
        paths.push(...venuePaths(p.previousSlug), ...venuePaths(p.slug))
      }
    } else {
      const p = e.params
      tags.push(venueTag(p.venueId), venueTag(p.intoVenueId), ...p.areas.flatMap(areaTags))
      paths.push(...venuePaths(p.slug))
    }
  }
  if (events.length > 0) tags.push(SITEMAP_TAG)
  return { tags: dedupe(tags), paths: dedupe(paths) }
}

/** Area paths in every locale (for tests and callers that prefer paths to tags). */
export const areaPaths = (a: Area) => SEO_LOCALES.map((l) => areaPath(l, a.provinceId, a.wardSlug))

const dedupe = (xs: readonly string[]) => [...new Set(xs)].sort()
