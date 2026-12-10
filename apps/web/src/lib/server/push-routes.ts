import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'

/*
 * Helpers of the service worker's route handlers (ADR 0041): same-origin JSON posts with
 * the session cookie, answered with problem codes (never sentences).
 */

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const problem = (status: number, code: string) =>
  NextResponse.json(
    { status, code },
    {
      status,
      headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
    },
  )

/** A browser sends Origin on POST; a different origin is refused (no cross-site writes). */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  return origin === null || origin === req.nextUrl.origin
}

export async function jsonBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await req.json()
    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}
