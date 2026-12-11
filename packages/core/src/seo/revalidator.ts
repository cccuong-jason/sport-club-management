import type { Revalidation } from './domain/tags'

/*
 * On-demand revalidation of the web's cached pages (ADR 0043). The worker's seo_revalidate
 * job calls a Revalidator; the HTTP adapter posts to the web's secret-protected route
 * `POST /api/revalidate`. Tests use the fake. Never logs the secret.
 */

export type Revalidator = {
  revalidate(r: Revalidation): Promise<void>
}

export type RevalidateErrorCode =
  'revalidate_unauthorized' | 'revalidate_rejected' | 'revalidate_failed' | 'revalidate_unreachable'

export class RevalidateError extends Error {
  constructor(
    readonly code: RevalidateErrorCode,
    readonly status: number | null = null,
  ) {
    super(code)
  }
}

export type HttpRevalidatorOptions = {
  /** e.g. https://example.vn/api/revalidate */
  url: string
  /** At least 32 characters; sent as a bearer token. */
  secret: string
  fetch?: typeof fetch
  timeoutMs?: number
}

export const MIN_REVALIDATE_SECRET_LENGTH = 32

/**
 * Plain http is allowed only where the request never leaves the machine: localhost, and a
 * single-label host name such as `web`, which is a service on the same compose network
 * (self-host mode, ADR 0049). Anything with a dot goes over https.
 */
function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' || host === '127.0.0.1' || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(host)
  )
}

export function httpRevalidator(o: HttpRevalidatorOptions): Revalidator {
  if (o.secret.length < MIN_REVALIDATE_SECRET_LENGTH) {
    throw new Error(
      `SEO_REVALIDATE_SECRET must have at least ${MIN_REVALIDATE_SECRET_LENGTH} characters`,
    )
  }
  const url = new URL(o.url)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) {
    throw new Error('SEO_REVALIDATE_URL must be https (or localhost, or a compose service name)')
  }
  const doFetch = o.fetch ?? fetch
  return {
    async revalidate(r) {
      let res: Response
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${o.secret}` },
          body: JSON.stringify({ tags: r.tags, paths: r.paths }),
          signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
        })
      } catch {
        throw new RevalidateError('revalidate_unreachable')
      }
      if (res.ok) return
      if (res.status === 401 || res.status === 403) {
        throw new RevalidateError('revalidate_unauthorized', res.status)
      }
      if (res.status === 400) throw new RevalidateError('revalidate_rejected', 400)
      throw new RevalidateError('revalidate_failed', res.status)
    },
  }
}

/** Reads SEO_REVALIDATE_URL and SEO_REVALIDATE_SECRET; null when either is missing. */
export function revalidatorFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
): Revalidator | null {
  const url = env.SEO_REVALIDATE_URL?.trim()
  const secret = env.SEO_REVALIDATE_SECRET?.trim()
  if (!url || !secret) return null
  return httpRevalidator({ url, secret, ...(fetchImpl ? { fetch: fetchImpl } : {}) })
}

/** In-memory revalidator for tests: records calls, can fail the next n calls. */
export class FakeRevalidator implements Revalidator {
  readonly calls: Revalidation[] = []
  private failures: RevalidateError[] = []

  failNext(n = 1, code: RevalidateErrorCode = 'revalidate_failed') {
    for (let i = 0; i < n; i++) this.failures.push(new RevalidateError(code, 500))
  }

  async revalidate(r: Revalidation): Promise<void> {
    const f = this.failures.shift()
    if (f) throw f
    this.calls.push({ tags: [...r.tags], paths: [...r.paths] })
  }

  get tags(): string[] {
    return [...new Set(this.calls.flatMap((c) => c.tags))].sort()
  }

  get paths(): string[] {
    return [...new Set(this.calls.flatMap((c) => c.paths))].sort()
  }
}
