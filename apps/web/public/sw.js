/* global self -- the ServiceWorkerGlobalScope */
/*
 * Service worker for web push (ADR 0030, 0041). It holds no copy: the sentence comes from
 * /api/push/render in the reader's locale. When the payload asks for a receipt, it tells
 * the server the notification was shown, so a pending SMS fallback is skipped.
 */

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
    data: { link: p.link, notificationId: p.notificationId, clubId: p.clubId },
  })
  if (p.receipt === true && typeof p.clubId === 'string') {
    await post(`/api/notifications/${encodeURIComponent(p.notificationId)}/receipt`, {
      clubId: p.clubId,
    })
  }
}

async function onClick(event) {
  event.notification.close()
  const link = event.notification.data && event.notification.data.link
  // Only same-origin paths: a payload never sends the reader elsewhere.
  const target =
    typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '/'
  const url = new URL(target, self.location.origin).href
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const w of windows) {
    if (w.url === url && 'focus' in w) return w.focus()
  }
  return self.clients.openWindow(url)
}

self.addEventListener('push', (event) => event.waitUntil(onPush(event)))
self.addEventListener('notificationclick', (event) => event.waitUntil(onClick(event)))
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
