import { revalidatePath, revalidateTag } from 'next/cache'
import { handleRevalidate } from '@/lib/server/seo'

/** On-demand revalidation of SEO pages and sitemaps (ADR 0043); called by the worker. */
export async function POST(req: Request) {
  return handleRevalidate(req, {
    secret: process.env.SEO_REVALIDATE_SECRET,
    revalidateTag,
    revalidatePath,
  })
}
