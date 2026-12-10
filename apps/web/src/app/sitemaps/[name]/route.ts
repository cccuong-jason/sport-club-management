import { ProvinceId } from '@scm/contract'
import {
  parseSitemapFileName,
  renderSitemapFileXml,
  SITEMAP_TAG,
  type SitemapFile,
} from '@scm/core'
import { unstable_cache } from 'next/cache'
import { getDb } from '@/lib/server/db'
import { SEO_FILE_CACHE, seoPagesPublic, seoSiteUrl } from '@/lib/server/seo'

/* One sitemap file (ADR 0043): areas.xml or venues-<province>-<part>.xml. */

const isProvince = (id: string): id is ProvinceId => ProvinceId.safeParse(id).success

const sitemapFile = unstable_cache(
  async (siteUrl: string, file: SitemapFile) =>
    renderSitemapFileXml(await getDb(), file, { siteUrl }),
  ['seo-sitemap-file'],
  { tags: [SITEMAP_TAG], revalidate: 86_400 },
)

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!seoPagesPublic()) return new Response('Not found', { status: 404 })
  const file = parseSitemapFileName((await params).name, isProvince)
  const xml = file ? await sitemapFile(seoSiteUrl(), file) : null
  if (!xml) return new Response('Not found', { status: 404 })
  return new Response(xml, {
    headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': SEO_FILE_CACHE },
  })
}
