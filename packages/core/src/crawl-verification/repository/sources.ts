import { createHash } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { sourceSiteLinks } from '../../db/crawl-verification-schema'
import { crawlSources } from '../../db/crawl-registry-schema'
import {
  organisationIndex,
  siteLinksFromPhones,
  type SiteLink,
  type SourceContext,
  type VenueTruthConfig,
} from '../../venue-truth/domain'
import { rowsOf } from '../../venue-truth/repository/tx'

/*
 * What a recompute knows about sources beyond one venue (ADR 0048): which registry sources
 * are on probation, and which sites one organisation runs. Runs as scm_venue_writer.
 */

/** Probation origins and the organisation index, loaded once per run (two small reads). */
export async function loadSourceContext(tx: Tx, cfg: VenueTruthConfig): Promise<SourceContext> {
  const probation = await tx
    .select({ id: crawlSources.id })
    .from(crawlSources)
    .where(eq(crawlSources.trust, 'probation'))
  const links = await tx
    .select({ a: sourceSiteLinks.siteA, b: sourceSiteLinks.siteB, reason: sourceSiteLinks.reason })
    .from(sourceSiteLinks)
  return {
    probationOrigins: new Set(probation.map((r) => r.id)),
    organisations: organisationIndex({
      groups: cfg.corroboration.organisations.groups,
      links: links as SiteLink[],
    }),
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/**
 * Rebuilds source_site_links from every web and directory number (siteLinksFromPhones).
 * Counts venues as canonical venues (a merged venue counts for the venue it joined).
 * Returns the links written.
 */
export async function refreshSourceSiteLinks(
  tx: Tx,
  cfg: VenueTruthConfig,
  now: Date,
): Promise<SiteLink[]> {
  const phones = rowsOf<{ family: string; phone: string; venues: number }>(
    await tx.execute(sql`
      select o.source_family as family, o.value #>> '{}' as phone,
        count(distinct coalesce(v.merged_into_id, v.id))::int as venues
      from observations o join venues v on v.id = o.venue_id
      where o.source in ('web_page', 'directory_site') and o.field in ('phone', 'zalo')
        and jsonb_typeof(o.value) = 'string'
      group by 1, 2`),
  )
  const totals = rowsOf<{ family: string; venues: number }>(
    await tx.execute(sql`
      select o.source_family as family,
        count(distinct coalesce(v.merged_into_id, v.id))::int as venues
      from observations o join venues v on v.id = o.venue_id
      where o.source in ('web_page', 'directory_site')
      group by 1`),
  )
  const o = cfg.corroboration.organisations
  const links = siteLinksFromPhones(
    phones.map((r) => ({ ...r, venues: Number(r.venues) })),
    totals.map((r) => ({ ...r, venues: Number(r.venues) })),
    { minVenues: o.sitePhoneMinVenues, minShare: o.sitePhoneMinShare },
  )
  await tx.delete(sourceSiteLinks)
  if (links.length > 0) {
    await tx.insert(sourceSiteLinks).values(
      links.map((l) => ({
        siteA: l.a,
        siteB: l.b,
        reason: l.reason,
        phoneHash: l.phone ? sha256(l.phone) : null,
        refreshedAt: now,
      })),
    )
  }
  return links
}
