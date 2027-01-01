/* global self, caches -- the ServiceWorkerGlobalScope */
/*
 * Service worker. It holds no copy.
 *
 * Without a network (ADR 0083) a page that cannot be fetched is answered with /<locale>/offline, kept with its styles,
 * picture and typeface. Nothing else is ever answered from the cache: no page of a person is kept.
 *
 * Web push (ADR 0030, 0041): the sentence comes from /api/push/render in the reader's locale. When the
 * payload asks for a receipt, it tells the server the notification was shown, so a pending SMS fallback is skipped.
 */

const OFFLINE = 'offline-v1'
const LOCALES = ['vi', 'en']
const PART = '/_next/static/'

/** Every address in `text` that `pattern` finds, whole. */
const found = (text, pattern, base) => [
  ...new Set([...text.matchAll(pattern)].map((m) => new URL(m[1], base).href)),
]

/** The offline pages and what they are drawn with, all or nothing. */
async function keepOffline() {
  const cache = await caches.open(OFFLINE)
  const add = async (url) => {
    const res = await fetch(url, { credentials: 'omit', cache: 'no-cache' })
    if (!res.ok || res.redirected) throw new Error(url)
    const text = await res.clone().text()
    return { url, res, text }
  }
  const pages = await Promise.all(
    LOCALES.map((l) => add(new URL(`/${l}/offline`, self.location.origin).href)),
  )
  const all = pages.map((p) => p.text).join('')
  const styles = await Promise.all(
    found(all, /href="([^"]+\.css[^"]*)"/g, self.location.origin).map(add),
  )
  const files = [
    ...found(all, /(\/states\/[\w.-]+\.webp)/g, self.location.origin),
    // The display face in Vietnamese and English; the other faces fall back to the system's.
    ...styles.flatMap((s) =>
      found(s.text, /url\(["']?([^"')]*(?:saira-900-italic|be-vietnam-pro-600)\.v[^"')]*)/g, s.url),
    ),
  ]
  await Promise.all([
    ...[...pages, ...styles].map(({ url, res }) => cache.put(url, res)),
    ...[...new Set(files)].map(async (url) => cache.put(url, await fetch(url))),
  ])
}

/** A page from the network, else the offline page in its language. */
async function pageOr(event) {
  try {
    return (await event.preloadResponse) || (await fetch(event.request))
  } catch (e) {
    const { pathname } = new URL(event.request.url)
    const locale = LOCALES.find((l) => pathname === `/${l}` || pathname.startsWith(`/${l}/`))
    const page = await caches.match(`/${locale || LOCALES[0]}/offline`, { cacheName: OFFLINE })
    if (page) return page
    throw e
  }
}

function onFetch(event) {
  const { request } = event
  if (request.method !== 'GET') return
  if (request.mode === 'navigate') return event.respondWith(pageOr(event))
  // Only what the offline page is made of, and only when the network does not answer.
  const { origin, pathname } = new URL(request.url)
  if (origin !== self.location.origin || self.navigator.onLine) return
  if (!pathname.startsWith('/states/') && !pathname.startsWith(PART)) return
  event.respondWith(
    caches.match(request.url, { cacheName: OFFLINE }).then((kept) => kept || fetch(request)),
  )
}

/** Same-origin JSON POST with the session cookie; resolves to the response or null. */
async function post(path, body) {
  try {
    return await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    return null
  }
}

function parsePayload(event) {
  try {
    const p = event.data ? event.data.json() : null
    return p && p.v === 1 && typeof p.notificationId === 'string' ? p : null
  } catch {
    return null
  }
}

async function textOf(p) {
  const res = await post('/api/push/render', {
    messageKey: p.messageKey,
    params: p.params,
    minimal: p.minimal,
  })
  if (res && res.ok) {
    try {
      const t = await res.json()
      if (typeof t.title === 'string' && typeof t.body === 'string') return t
    } catch {
      // fall through
    }
  }
  return { title: self.location.hostname, body: '' }
}

async function onPush(event) {
  const p = parsePayload(event)
  if (!p) return
  const { title, body } = await textOf(p)
  await self.registration.showNotification(title, {
    body,
    tag: p.tag,
    data: { link: p.link, notificationId: p.notificationId },
  })
  if (p.receipt === true) {
    await post(`/api/notifications/${encodeURIComponent(p.notificationId)}/receipt`, {})
  }
}

async function onClick(event) {
  event.notification.close()
  const { link, notificationId: id } = event.notification.data || {}
  // Only same-origin paths: a payload never sends the reader elsewhere.
  const target =
    typeof link === 'string' && link.startsWith('/') && !link.startsWith('//')
      ? link
      : // The server knows whether it is about a game or a club, and marks it read (ADR 0088).
        typeof id === 'string'
        ? `/api/notifications/${encodeURIComponent(id)}/open`
        : '/'
  const url = new URL(target, self.location.origin).href
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const w of windows) {
    if (w.url === url && 'focus' in w) return w.focus()
  }
  return self.clients.openWindow(url)
}

self.addEventListener('push', (event) => event.waitUntil(onPush(event)))
self.addEventListener('notificationclick', (event) => event.waitUntil(onClick(event)))
self.addEventListener('fetch', onFetch)
// Push works without the offline page, so a failure to keep it does not stop the install.
self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(keepOffline().catch(() => {}))
})
self.addEventListener('activate', (event) =>
  event.waitUntil(
    Promise.all([self.clients.claim(), self.registration.navigationPreload?.enable()]),
  ),
)
