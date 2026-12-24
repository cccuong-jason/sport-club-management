import 'server-only'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { returnPath } from '@/lib/return-path'

/** Drops a `redirect_url` that leads out of the app, before Clerk reads it from the address. */
export async function keepReturnInside(
  page: string,
  searchParams: Promise<{ redirect_url?: string | string[] }>,
) {
  const { redirect_url: raw } = await searchParams
  if (raw === undefined) return
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost'
  const scheme = h.get('x-forwarded-proto')?.split(',')[0] ?? 'http'
  if (returnPath(raw, `${scheme}://${host}`) === null) redirect(page)
}
