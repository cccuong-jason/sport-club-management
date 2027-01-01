/*
 * Push to this browser: what it can do, and turning it on and off (ADR 0088). Browser only.
 * The browser's permission is asked for in `subscribe`, which only ever runs after a tap.
 */

export type PushState =
  | 'off'
  | 'on'
  /** The person, or the system, refused this site. Only the browser's own settings undo it. */
  | 'blocked'
  | 'unsupported'
  /** Safari on iPhone and iPad: only an app on the home screen can get push. */
  | 'homeScreen'

/** An iPad says it is a Mac; a Mac has no touch screen. */
export const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** Where the browser keeps its permission for a site, which each of the three says in its own words. */
export const permissionPlace = () =>
  isIos()
    ? 'ios'
    : /Safari/.test(navigator.userAgent) && !/Chrom|Android/.test(navigator.userAgent)
      ? 'safari'
      : 'browser'

const canPush = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const bytesOf = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

const sameKey = (s: PushSubscription, key: string) => {
  const has = s.options.applicationServerKey
  const wanted = bytesOf(key)
  // A browser that does not say which key it was made with is taken at its word.
  return !has || new Uint8Array(has).every((b, i) => b === wanted[i])
}

/** This browser's subscription made with our key, if there is one. */
export async function currentSubscription(key: string): Promise<PushSubscription | null> {
  const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  return s && sameKey(s, key) ? s : null
}

/** What the browser says by itself. `isOn` asks the server whether the subscription is this person's. */
export async function readPushState(
  key: string,
  isOn: (endpoint: string) => Promise<boolean>,
): Promise<PushState> {
  if (!canPush()) {
    const alone = window.matchMedia('(display-mode: standalone)').matches
    return isIos() && !alone ? 'homeScreen' : 'unsupported'
  }
  if (Notification.permission === 'denied') return 'blocked'
  if (Notification.permission !== 'granted') return 'off'
  const s = await currentSubscription(key)
  return s && (await isOn(s.endpoint)) ? 'on' : 'off'
}

/**
 * Asks for the permission, when it was not given before, and subscribes. Call it from the tap itself, with
 * nothing awaited before it: Safari refuses otherwise. `save` registers it at the server; when that fails
 * the browser does not keep it either.
 */
export async function subscribe(
  key: string,
  save: (subscription: PushSubscriptionJSON) => Promise<boolean>,
): Promise<PushState> {
  const answer = await Notification.requestPermission()
  if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'off'
  await navigator.serviceWorker.register('/sw.js')
  const { pushManager } = await navigator.serviceWorker.ready
  const old = await pushManager.getSubscription()
  // Made with a key we no longer have: nothing can be sent to it.
  if (old && !sameKey(old, key)) await old.unsubscribe()
  const s = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytesOf(key),
  })
  const saved = await save(s.toJSON()).catch(() => false)
  if (saved) return 'on'
  await s.unsubscribe()
  throw new Error('The subscription was not saved')
}

/** Ends it in the browser first: whatever the server still has of it then reaches nobody. */
export async function unsubscribe(
  key: string,
  remove: (endpoint: string) => Promise<void>,
): Promise<PushState> {
  const s = await currentSubscription(key)
  if (s) {
    await s.unsubscribe()
    await remove(s.endpoint)
  }
  return 'off'
}
