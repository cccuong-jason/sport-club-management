import { NextResponse, type NextRequest } from 'next/server'
import { AreaCode } from '@scm/contract'
import { DomainError, getAreaOutline } from '@scm/core'
import { getDb } from '@/lib/server/db'
import { publicCaller } from '@/lib/server/map-api'
import { problem } from '@/lib/server/push-routes'

/** An area's outline by GSO code (ADR 0067). `v` names the data's version: kept for good then. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = AreaCode.safeParse((await params).code)
  if (!code.success) return problem(400, 'validation_failed')
  const { refused } = await publicCaller(req, 'areas')
  if (refused) return refused
  try {
    const area = await getAreaOutline(await getDb(), code.data)
    const fixed = req.nextUrl.searchParams.get('v') === area.version
    return NextResponse.json(area, {
      headers: {
        'cache-control': fixed
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600, stale-while-revalidate=86400',
      },
    })
  } catch (e) {
    if (e instanceof DomainError && e.code === 'not_found') return problem(404, 'not_found')
    throw e
  }
}
