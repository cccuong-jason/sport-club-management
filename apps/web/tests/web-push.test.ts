import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  END_LIMIT_MS,
  endSubscription,
  permissionPlace,
  readPushState,
  subscribe,
  unsubscribe,
} from '@/lib/web-push'

/* What a browser can do with push, on fakes of its parts (lib/web-push.ts). */

const KEY = 'AQID' // the bytes 1, 2, 3
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1'
const MAC_SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const CHROME =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

const order: string[] = []
function subscriptionWith(key: number[] | null, endpoint = 'https://push.example/1') {
  const s = {
    endpoint,
    options: { applicationServerKey: key && new Uint8Array(key).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    unsubscribe: vi.fn(async () => {
      order.push('unsubscribed')
      if (held === s) held = null
      return true
    }),
  }
  return s
}
let held: ReturnType<typeof subscriptionWith> | null
const ask = vi.fn<() => Promise<NotificationPermission>>()
const pushManager = {
  getSubscription: async () => held,
  subscribe: vi.fn(async () => (held = subscriptionWith([1, 2, 3], 'https://push.example/new'))),
}

function browser(
  ua: string,
  permission: NotificationPermission | null,
  { alone = false, touch = 0 } = {},
) {
  vi.stubGlobal('navigator', {
    userAgent: ua,
    maxTouchPoints: touch,
    ...(permission && {
      serviceWorker: {
        getRegistration: async () => ({ pushManager }),
        register: vi.fn(async () => ({})),
        ready: Promise.resolve({ pushManager }),
      },
    }),
  })
  if (permission) {
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', { permission, requestPermission: ask })
  }
  vi.stubGlobal('matchMedia', () => ({ matches: alone }))
}
const mine = vi.fn(async () => true)

beforeEach(() => {
  held = null
  order.length = 0
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())

describe('the state', () => {
  it('a browser without push, and Safari on an iPhone or iPad outside the home screen', async () => {
    browser(CHROME, null)
    expect(await readPushState(KEY, mine)).toBe('unsupported')
    browser(IPHONE, null)
    expect(await readPushState(KEY, mine)).toBe('homeScreen')
    // An iPad says it is a Mac.
    browser(MAC_SAFARI, null, { touch: 5 })
    expect(await readPushState(KEY, mine)).toBe('homeScreen')
    browser(MAC_SAFARI, null)
    expect(await readPushState(KEY, mine)).toBe('unsupported')
    // From the home screen an old iOS still has no push.
    browser(IPHONE, null, { alone: true })
    expect(await readPushState(KEY, mine)).toBe('unsupported')
  })

  it('blocked, off and on; looking never asks for the permission', async () => {
    browser(CHROME, 'denied')
    expect(await readPushState(KEY, mine)).toBe('blocked')
    browser(CHROME, 'default')
    expect(await readPushState(KEY, mine)).toBe('off')
    browser(CHROME, 'granted')
    expect(await readPushState(KEY, mine)).toBe('off')
    expect(mine).not.toHaveBeenCalled()
    held = subscriptionWith([1, 2, 3])
    expect(await readPushState(KEY, mine)).toBe('on')
    expect(mine).toHaveBeenCalledWith('https://push.example/1')
    expect(ask).not.toHaveBeenCalled()
  })

  it('off for a subscription of somebody else here, or made with another key', async () => {
    browser(CHROME, 'granted')
    held = subscriptionWith([1, 2, 3])
    expect(await readPushState(KEY, async () => false)).toBe('off')
    held = subscriptionWith([9, 9, 9])
    expect(await readPushState(KEY, mine)).toBe('off')
  })

  it('says where the permission is kept', () => {
    browser(CHROME, 'denied')
    expect(permissionPlace()).toBe('browser')
    browser(MAC_SAFARI, 'denied')
    expect(permissionPlace()).toBe('safari')
    browser(IPHONE, 'denied', { alone: true })
    expect(permissionPlace()).toBe('ios')
  })
})

describe('turning it on', () => {
  it('asks first, then subscribes with the key and saves it', async () => {
    browser(CHROME, 'default')
    ask.mockResolvedValue('granted')
    const save = vi.fn(async () => true)
    const done = subscribe(KEY, save)
    // Within the tap: nothing may be awaited before the question.
    expect(ask).toHaveBeenCalledOnce()
    expect(await done).toBe('on')
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3]),
    })
    expect(save).toHaveBeenCalledWith({
      endpoint: 'https://push.example/new',
      keys: { p256dh: 'p', auth: 'a' },
    })
  })

  it('refused or put off: nothing is subscribed or saved', async () => {
    browser(CHROME, 'default')
    const save = vi.fn(async () => true)
    ask.mockResolvedValue('denied')
    expect(await subscribe(KEY, save)).toBe('blocked')
    ask.mockResolvedValue('default')
    expect(await subscribe(KEY, save)).toBe('off')
    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('a subscription with an older key is replaced', async () => {
    browser(CHROME, 'granted')
    ask.mockResolvedValue('granted')
    const old = (held = subscriptionWith([9, 9, 9]))
    expect(await subscribe(KEY, async () => true)).toBe('on')
    expect(old.unsubscribe).toHaveBeenCalled()
  })

  it('not saved at the server: the browser does not keep it either', async () => {
    browser(CHROME, 'granted')
    ask.mockResolvedValue('granted')
    const broken = async () => {
      throw new Error('offline')
    }
    for (const save of [async () => false, broken]) {
      await expect(subscribe(KEY, save)).rejects.toThrow()
      expect(held).toBeNull()
    }
  })
})

it('turning it off ends it here first, then at the server', async () => {
  browser(CHROME, 'granted')
  held = subscriptionWith([1, 2, 3])
  const remove = vi.fn(async () => void order.push('removed'))
  expect(await unsubscribe(KEY, remove)).toBe('off')
  expect(order).toEqual(['unsubscribed', 'removed'])
  expect(remove).toHaveBeenCalledWith('https://push.example/1')
  expect(await unsubscribe(KEY, remove)).toBe('off')
  expect(remove).toHaveBeenCalledOnce()
})

describe('at a sign-out', () => {
  const broken = async () => {
    throw new Error('broken')
  }

  it('ends it here and at the server, also one made with an older key', async () => {
    browser(CHROME, 'granted')
    const s = (held = subscriptionWith([9, 9, 9]))
    const remove = vi.fn(async () => undefined)
    await endSubscription(remove)
    expect(s.unsubscribe).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledWith('https://push.example/1')
  })

  it('without push, or without a subscription, there is nothing to do', async () => {
    const remove = vi.fn(async () => undefined)
    browser(CHROME, null)
    await endSubscription(remove)
    browser(CHROME, 'granted')
    await endSubscription(remove)
    expect(remove).not.toHaveBeenCalled()
  })

  it('one side fails: the other is still tried, and nothing is thrown', async () => {
    browser(CHROME, 'granted')
    const s = (held = subscriptionWith([1, 2, 3]))
    await endSubscription(broken)
    expect(s.unsubscribe).toHaveBeenCalled()

    held = subscriptionWith([1, 2, 3])
    held.unsubscribe.mockImplementation(broken)
    const remove = vi.fn(async () => undefined)
    await endSubscription(remove)
    expect(remove).toHaveBeenCalled()
  })

  it('no answer: it stops waiting', async () => {
    vi.useFakeTimers()
    try {
      browser(CHROME, 'granted')
      held = subscriptionWith([1, 2, 3])
      const over = vi.fn()
      void endSubscription(() => new Promise(() => undefined)).then(over)
      await vi.advanceTimersByTimeAsync(END_LIMIT_MS - 1)
      expect(over).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(over).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
