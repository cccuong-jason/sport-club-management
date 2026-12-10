import { describe, expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const { handleRevalidate, seoPagesPublic, seoSiteUrl } = await import('@/lib/server/seo')
const { isUnlocalizedPath } = await import('@/lib/unlocalized')

/* SEO route helpers (ADR 0043): the revalidate endpoint, site origin, unlocalized paths. */

const SECRET = 'r'.repeat(40)

function call(
  body: unknown,
  auth: string | null = `Bearer ${SECRET}`,
  secret: string | null = SECRET,
) {
  const revalidateTag = vi.fn()
  const revalidatePath = vi.fn()
  const req = new Request('http://localhost/api/revalidate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return {
    res: handleRevalidate(req, { secret: secret ?? undefined, revalidateTag, revalidatePath }),
    revalidateTag,
    revalidatePath,
  }
}

const codeOf = async (res: Response) => ((await res.json()) as { code: string }).code

describe('POST /api/revalidate', () => {
  test('revalidates the tags and paths it was given', async () => {
    const c = call({ tags: ['sitemap', 'area:ha-noi'], paths: ['/vi/venues/san-a'] })
    const res = await c.res
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ revalidated: { tags: 2, paths: 1 } })
    expect(c.revalidateTag.mock.calls.map((a) => a[0])).toEqual(['sitemap', 'area:ha-noi'])
    expect(c.revalidatePath).toHaveBeenCalledWith('/vi/venues/san-a')
  })

  test('401 without the right bearer secret; nothing revalidated', async () => {
    for (const auth of [null, 'Bearer wrong', `Basic ${SECRET}`, `Bearer ${SECRET}x`]) {
      const c = call({ tags: ['sitemap'] }, auth)
      const res = await c.res
      expect(res.status).toBe(401)
      expect(await codeOf(res)).toBe('unauthorized')
      expect(c.revalidateTag).not.toHaveBeenCalled()
    }
  })

  test('503 when no secret (or a short one) is configured', async () => {
    for (const secret of [null, '', 'short']) {
      const res = await call({ tags: ['sitemap'] }, 'Bearer short', secret).res
      expect(res.status).toBe(503)
      expect(await codeOf(res)).toBe('revalidate_not_configured')
    }
  })

  test('400 for bad bodies', async () => {
    for (const body of ['{not json', { tags: [] }, { tags: ['nope'] }, { paths: ['https://x'] }]) {
      const res = await call(body).res
      expect(res.status).toBe(400)
      expect(res.headers.get('content-type')).toBe('application/problem+json')
    }
  })
})

describe('helpers', () => {
  test('site origin and the public switch', () => {
    expect(seoSiteUrl({ NEXT_PUBLIC_APP_URL: 'https://a.example/' })).toBe('https://a.example')
    expect(seoSiteUrl({})).toBe('http://localhost:3000')
    expect(seoPagesPublic({ SEO_PAGES_PUBLIC: 'true' })).toBe(true)
    expect(seoPagesPublic({})).toBe(false)
  })

  test('sitemaps and robots.txt skip locale routing', () => {
    for (const p of [
      '/robots.txt',
      '/sitemap.xml',
      '/sitemaps/areas.xml',
      '/api/revalidate',
      '/files/a.png',
    ]) {
      expect(isUnlocalizedPath(p), p).toBe(true)
    }
    for (const p of ['/', '/vi/venues/x', '/sitemaps', '/robots.txt/x'])
      expect(isUnlocalizedPath(p), p).toBe(false)
  })
})
