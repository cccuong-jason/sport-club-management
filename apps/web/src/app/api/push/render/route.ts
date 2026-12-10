import { NextResponse, type NextRequest } from 'next/server'
import { getTranslations } from 'next-intl/server'
import { routing } from '@/i18n/routing'
import { messageValues } from '@/lib/message-values'
import { jsonBody, problem, sameOrigin } from '@/lib/server/push-routes'
import { getSession } from '@/lib/server/session'

const KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,63}$/

function paramsOf(raw: unknown): Record<string, string | number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' || typeof v === 'number') out[k] = v
    else if (typeof v === 'boolean') out[k] = v ? 1 : 0
    else if (v !== null) return null
  }
  return out
}

/**
 * The text of a web push (ADR 0041): the service worker carries no copy, so it asks for
 * the notification's sentence in the reader's locale (the next-intl cookie). Body:
 * `{ messageKey, params, minimal }` from the push payload. A minimal payload, an unknown
 * key or params that do not fit fall back to the generic line.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return problem(403, 'forbidden')
  if (!(await getSession())) return problem(401, 'unauthenticated')
  const body = await jsonBody(req)
  const cookieLocale = req.cookies.get('NEXT_LOCALE')?.value
  const locale = (routing.locales as readonly string[]).includes(cookieLocale ?? '')
    ? cookieLocale!
    : routing.defaultLocale
  const brand = await getTranslations({ locale, namespace: 'Brand' })
  const t = await getTranslations({ locale, namespace: 'Notifications' })
  const fallback = t('messages.legacy')
  const key = typeof body?.messageKey === 'string' ? body.messageKey : ''
  const params = paramsOf(body?.params)
  let text = fallback
  if (body?.minimal !== true && KEY_RE.test(key) && params) {
    const full = `messages.${key}` as Parameters<typeof t>[0]
    if (t.has(full)) {
      try {
        text = t(full, messageValues(params, locale))
      } catch {
        text = fallback
      }
    }
  }
  return NextResponse.json(
    { title: brand('name'), body: text },
    { headers: { 'cache-control': 'no-store' } },
  )
}
