import 'server-only'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { returnPath } from '@/lib/return-path'

type Query = Promise<{ redirect_url?: string | string[] }>

/**
 * The page somebody came from (`redirect_url`), as a path of this app; null without one. An address that
 * leads out of the app is dropped, before Clerk reads it from the address bar.
 */
export async function keepReturnInside(page: string, searchParams: Query): Promise<string | null> {
  const { redirect_url: raw } = await searchParams
  if (raw === undefined) return null
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost'
  const scheme = h.get('x-forwarded-proto')?.split(',')[0] ?? 'http'
  const path = returnPath(raw, `${scheme}://${host}`)
  if (path === null) redirect(page)
  return path
}

/** An auth page of this app that goes on to `back` afterwards. */
export const withReturn = (page: string, back: string | null) =>
  back === null ? page : `${page}?redirect_url=${encodeURIComponent(back)}`
