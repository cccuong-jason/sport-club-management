// The edge Workers' proxy (apps/edge, ADR 0050) against the live self-hosted web and API, run
// by selfhost-smoke.sh inside the compose network (node --import tsx, worker image). The
// Workers VPC binding is emulated the way Cloudflare documents it: the connection goes to the
// configured service (web:3000, api:4000) whatever the URL says, and the URL host becomes the
// Host header. Cloudflare itself is not involved.
//
//   node --import tsx edge-smoke.mts <site origin> <api origin>
import { request as httpRequest } from 'node:http'
import { Readable } from 'node:stream'
import { proxy, type Env, type Upstream } from '/edge/src/proxy.ts'

const [site, api] = process.argv.slice(2)
if (!site || !api) throw new Error('usage: edge-smoke.mts <site origin> <api origin>')

// node:http, not fetch: Node's fetch replaces a Host header, the binding does not.
function binding(service: string): Upstream {
  const [host, port] = service.split(':')
  return {
    fetch(input, init) {
      return new Promise((resolve, reject) => {
        const u = new URL(input)
        const headers: Record<string, string> = {}
        new Headers(init.headers).forEach((v, k) => (headers[k] = v))
        headers.host = u.host
        const req = httpRequest(
          { host, port: Number(port), method: init.method, path: u.pathname + u.search, headers },
          (res) => {
            const h = new Headers()
            for (const [k, v] of Object.entries(res.headers)) {
              if (Array.isArray(v)) v.forEach((x) => h.append(k, x))
              else if (v !== undefined) h.set(k, v)
            }
            const empty = res.statusCode === 204 || res.statusCode === 304 || init.method === 'HEAD'
            resolve(
              new Response(empty ? null : (Readable.toWeb(res) as unknown as ReadableStream), {
                status: res.statusCode,
                statusText: res.statusMessage,
                headers: h,
              }),
            )
          },
        )
        req.on('error', reject)
        const body = init.body as ReadableStream<Uint8Array> | null | undefined
        if (body) Readable.fromWeb(body as never).pipe(req)
        else req.end()
      })
    },
  }
}

const web: Env = { ORIGIN: binding('web:3000'), TARGET: 'web', MAX_BODY_BYTES: '6291456' }
const apiEnv: Env = { ORIGIN: binding('api:4000'), TARGET: 'api', MAX_BODY_BYTES: '1048576' }
const edge = { 'cf-connecting-ip': '203.0.113.7' }
let failed = 0
function check(name: string, ok: boolean, detail: string) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${detail}`)
  if (!ok) failed++
}

const robots = await proxy(new Request(`${site}/robots.txt`, { headers: edge }), web)
check('web /robots.txt', robots.status === 200, `${robots.status}`)
await robots.body?.cancel()

const landing = await proxy(new Request(`${site}/`, { headers: edge }), web)
const location = landing.headers.get('location')
check(
  'web / (redirects stay on the public https origin)',
  landing.status === 200 ||
    (landing.status >= 300 &&
      landing.status < 400 &&
      (location?.startsWith('/') || location?.startsWith(`${site}/`) || location === site) ===
        true),
  `${landing.status} ${location ?? ''}`,
)
await landing.body?.cancel()

const health = await proxy(new Request(`${api}/health`, { headers: edge }), apiEnv)
const body = await health.text()
check('api /health', health.status === 200 && body.includes('"status":"ok"'), `${health.status}`)

const tooBig = await proxy(
  new Request(`${api}/health`, {
    method: 'POST',
    body: 'x',
    headers: { ...edge, 'content-length': '2000000' },
  }),
  apiEnv,
)
check(
  'api body cap',
  tooBig.status === 413,
  `${tooBig.status} ${tooBig.headers.get('content-type')}`,
)

const down = await proxy(new Request(`${api}/health`), { ...apiEnv, ORIGIN: binding('api:1') })
check('unreachable service answers 502', down.status === 502, `${down.status}`)

if (failed > 0) process.exit(1)
console.log('edge smoke: ok')
