import { NextResponse, type NextRequest } from 'next/server'
import { getTranslations } from 'next-intl/server'
import { listMapWards } from '@scm/core'
import { routing } from '@/i18n/routing'
import { groupAreas } from '@/lib/areas'
import { getDb } from '@/lib/server/db'
import { problem } from '@/lib/server/push-routes'
import { getSession } from '@/lib/server/session'

/**
 * The areas a player can pick by hand (ADR 0062): the same whole list for everyone, so the pick
 * itself stays on the device.
 */
export async function GET(req: NextRequest) {
  if (!(await getSession())) return problem(401, 'unauthenticated')
  const asked = req.nextUrl.searchParams.get('locale')
  const locale = routing.locales.find((l) => l === asked) ?? routing.defaultLocale
  const [t, wards] = await Promise.all([
    getTranslations({ locale, namespace: 'SeoPages.provinces' }),
    listMapWards(await getDb()),
  ])
  const name = (id: string) =>
    t.has(id as Parameters<typeof t>[0]) ? t(id as Parameters<typeof t>[0]) : id
  return NextResponse.json(groupAreas(wards, name, locale), {
    headers: { 'cache-control': 'private, max-age=3600' },
  })
}
