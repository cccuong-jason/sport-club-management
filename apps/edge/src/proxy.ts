/**
 * Reverse proxy from a Worker on workers.dev to one service of the self-hosted stack, through
 * a Workers VPC service binding (ADR 0050). Two Workers run this code: scm-web (binding to
 * web:3000) and scm-api (binding to api:4000).
 *
 * The binding routes by its VPC service configuration only: the URL host becomes the Host
 * header and the port is ignored. So the upstream request keeps the public host, and the app
 * sees the Host and Origin a browser sent (Next.js server actions compare them).
 *
 * Kept cheap on purpose (Workers Free allows 10 ms CPU per request): header copies, no body
 * parsing, bodies streamed through untouched except when a request has no Content-Length.
 */

/** The part of a Workers service binding (Fetcher) this proxy uses. */
export interface Upstream {
  fetch(input: string, init: RequestInit): Promise<Response>
}

export interface Env {
  /** The Workers VPC service binding (vpc_services in wrangler.jsonc). */
  ORIGIN: Upstream
  /** `web` or `api`: picks the error format. */
  TARGET: string
  /** Largest request body accepted, in bytes (a decimal string). */
  MAX_BODY_BYTES?: string
}

/** RFC 9110 section 7.6.1 connection-specific fields, plus the common non-standard ones. */
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]

/** Forwarding fields a client could forge: replaced, never passed on. */
const FORWARDING = [
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
  'x-real-ip',
]

export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024

/** Removes hop-by-hop fields, including those the Connection field names. */
export function stripHopByHop(headers: Headers): Headers {
  const listed = headers.get('connection')
  if (listed) {
    for (const name of listed.split(',')) {
      const n = name.trim().toLowerCase()
      if (n) headers.delete(n)
    }
  }
  for (const name of HOP_BY_HOP) headers.delete(name)
  return headers
}

/** Headers for the upstream request: the client's, minus hop-by-hop and forged forwarding. */
export function upstreamHeaders(request: Request, publicHost: string): Headers {
  const headers = stripHopByHop(new Headers(request.headers))
  for (const name of FORWARDING) headers.delete(name)
  headers.delete('host')
  headers.set('x-forwarded-host', publicHost)
  headers.set('x-forwarded-proto', 'https')
  // Set by Cloudflare at the edge; a client cannot forge it. The API's rate limiter keys on
  // the first X-Forwarded-For entry, so it holds this one address only.
  const ip = request.headers.get('cf-connecting-ip')
  if (ip) {
    headers.set('x-forwarded-for', ip)
    headers.set('x-real-ip', ip)
  }
  return headers
}

/** Paths whose responses carry no user data even when the request had a session cookie. */
function isPublicAsset(pathname: string): boolean {
  return pathname.startsWith('/_next/static/') || pathname === '/favicon.ico'
}

/**
 * A response to a request with credentials (or one that sets a cookie) must not be stored by
 * any shared cache: it becomes `private, no-store` unless the app already said private or
 * no-store. These Workers never use the Cache API, and workers.dev does not cache Worker
 * responses; this guards the browser side and any cache added later.
 */
export function needsPrivateCaching(
  request: Request,
  response: Response,
  pathname: string,
): boolean {
  const cc = response.headers.get('cache-control') ?? ''
  if (/(^|[\s,])(private|no-store)([\s,=]|$)/i.test(cc)) return false
  if (response.headers.has('set-cookie')) return true
  if (request.headers.has('authorization')) return true
  return request.headers.has('cookie') && !isPublicAsset(pathname)
}

/** Passes at most `max` bytes, then errors the stream and reports it. */
function capped(body: ReadableStream<Uint8Array>, max: number, onExceeded: () => void) {
  let seen = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > max) {
          onExceeded()
          controller.error(new Error('request body too large'))
          return
        }
        controller.enqueue(chunk)
      },
    }),
  )
}

function maxBodyBytes(env: Env): number {
  const n = Number(env.MAX_BODY_BYTES)
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_MAX_BODY_BYTES
}

/** An error answered by the edge itself: problem+json for the API, plain text for the site. */
export function edgeError(env: Env, status: number, code: string, title: string): Response {
  const headers = new Headers({ 'cache-control': 'no-store' })
  if (env.TARGET === 'api') {
    headers.set('content-type', 'application/problem+json')
    return new Response(JSON.stringify({ type: 'about:blank', title, status, code }), {
      status,
      headers,
    })
  }
  headers.set('content-type', 'text/plain; charset=utf-8')
  return new Response(`${status} ${title}\n`, { status, headers })
}

export async function proxy(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  if (request.headers.get('upgrade')) {
    // No WebSocket or other upgrade in the apps; refuse rather than half-proxy one.
    return edgeError(env, 501, 'upgrade_not_supported', 'Not Implemented')
  }

  const max = maxBodyBytes(env)
  let body: ReadableStream<Uint8Array> | null = null
  let exceeded = false
  if (request.body && request.method !== 'GET' && request.method !== 'HEAD') {
    const length = request.headers.get('content-length')
    if (length !== null) {
      if (!/^\d+$/.test(length) || Number(length) > max) {
        return edgeError(env, 413, 'payload_too_large', 'Content Too Large')
      }
      body = request.body
    } else {
      body = capped(request.body, max, () => {
        exceeded = true
      })
    }
  }

  let upstream: Response
  try {
    upstream = await env.ORIGIN.fetch(`http://${url.host}${url.pathname}${url.search}`, {
      method: request.method,
      headers: upstreamHeaders(request, url.host),
      body,
      redirect: 'manual',
    })
  } catch {
    if (exceeded) return edgeError(env, 413, 'payload_too_large', 'Content Too Large')
    return edgeError(env, 502, 'upstream_unreachable', 'Bad Gateway')
  }

  const headers = stripHopByHop(new Headers(upstream.headers))
  // The app saw http on the hop from the tunnel; the client is on https.
  const location = headers.get('location')
  if (location?.startsWith(`http://${url.host}/`) || location === `http://${url.host}`) {
    headers.set('location', `https://${location.slice('http://'.length)}`)
  }
  if (needsPrivateCaching(request, upstream, url.pathname)) {
    headers.set('cache-control', 'private, no-store')
  }
  // The body streams through as it arrives (Server-Sent Events and React streaming included).
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  })
}
