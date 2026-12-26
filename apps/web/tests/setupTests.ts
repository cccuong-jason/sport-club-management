import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import React from 'react'

declare global {
  var __TEST_INTL__: {
    locale: string
    translate: (key: string) => string
  }

  var __TEST_ROUTER__: {
    pathname: string
    replace: ReturnType<typeof vi.fn>
  }

  var __TEST_THEME__: {
    theme: string
    setTheme: ReturnType<typeof vi.fn>
  }
}

const intlState = {
  locale: 'en',
  translate: (key: string) => key,
}

const routerState = {
  pathname: '/current-path',
  replace: vi.fn(),
}

const themeState = {
  theme: 'light',
  setTheme: vi.fn(),
}

Object.assign(globalThis, {
  __TEST_INTL__: intlState,
  __TEST_ROUTER__: routerState,
  __TEST_THEME__: themeState,
})

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
})

let rafTick = 0
window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
  rafTick += 1000
  callback(rafTick)
  return rafTick
}) as typeof window.requestAnimationFrame
window.cancelAnimationFrame = vi.fn()
Element.prototype.scrollIntoView = vi.fn()

class MockObserver {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}

Object.assign(globalThis, {
  ResizeObserver: MockObserver,
  IntersectionObserver: MockObserver,
})

vi.mock('next/image', () => ({
  __esModule: true,
  default: ({
    fill: _fill,
    priority: _priority,
    ...props
  }: React.ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean
    priority?: boolean
  }) => React.createElement('img', props),
}))

vi.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    React.createElement('a', { href, ...props }, children),
}))

// Components render message keys ("Events.title") unless a test sets `translate`.
// Assertions use keys or the messages files, never hardcoded copy.
vi.mock('next-intl', () => ({
  useTranslations: (namespace?: string) => {
    const full = (key: string) => (namespace ? `${namespace}.${key}` : key)
    const t = (key: string, _values?: Record<string, unknown>) =>
      globalThis.__TEST_INTL__.translate(full(key))
    return Object.assign(t, { has: () => true, rich: t, markup: t, raw: t })
  },
  useLocale: () => globalThis.__TEST_INTL__.locale,
}))

// Server components: the same keys, awaited (`render(await Footer())`).
vi.mock('next-intl/server', async () => {
  const intl = await import('next-intl')
  return {
    getTranslations: async (ns?: string | { namespace?: string }) =>
      intl.useTranslations((typeof ns === 'string' ? ns : ns?.namespace) as never),
    getLocale: async () => intl.useLocale(),
  }
})

vi.mock('next-themes', () => ({
  useTheme: () => ({
    ...globalThis.__TEST_THEME__,
    resolvedTheme: globalThis.__TEST_THEME__.theme,
  }),
}))

vi.mock('@clerk/nextjs', () => ({
  SignInButton: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'sign-in-button' }, children),
}))

vi.mock('@/i18n/routing', () => ({
  useRouter: () => globalThis.__TEST_ROUTER__,
  usePathname: () => globalThis.__TEST_ROUTER__.pathname,
  Link: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    React.createElement('a', { href, ...props }, children),
  routing: {
    locales: ['vi', 'en'],
    defaultLocale: 'vi',
  },
}))

vi.mock('framer-motion', async () => {
  const ReactModule = await vi.importActual<typeof React>('react')

  const motion = new Proxy(
    {},
    {
      get: (_, tag: string) =>
        ReactModule.forwardRef(
          (
            {
              children,
              animate,
              exit,
              initial,
              transition,
              variants,
              viewport,
              whileInView,
              ...props
            }: React.HTMLAttributes<HTMLElement> & {
              children?: React.ReactNode
              animate?: unknown
              exit?: unknown
              initial?: unknown
              transition?: unknown
              variants?: unknown
              viewport?: unknown
              whileInView?: unknown
            },
            ref,
          ) =>
            ReactModule.createElement(
              tag,
              {
                ref,
                ...props,
              },
              children,
            ),
        ),
    },
  )

  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
    useScroll: () => ({ scrollYProgress: 0 }),
    useTransform: (_value: unknown, _input: unknown, output: unknown[]) => output[0],
    useMotionValue: (initial: number) => ({
      get: () => initial,
      set: vi.fn(),
    }),
    useSpring: (value: unknown) => value,
  }
})

beforeEach(() => {
  globalThis.__TEST_INTL__.locale = 'en'
  globalThis.__TEST_INTL__.translate = (key: string) => key
  globalThis.__TEST_ROUTER__.pathname = '/current-path'
  globalThis.__TEST_ROUTER__.replace.mockReset()
  globalThis.__TEST_THEME__.theme = 'light'
  globalThis.__TEST_THEME__.setTheme.mockReset()
  rafTick = 0
})

afterEach(() => {
  cleanup()
})
