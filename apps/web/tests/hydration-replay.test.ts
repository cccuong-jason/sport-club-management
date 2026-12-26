import { createRequire } from 'node:module'
import type * as ReactModule from 'react'
import type * as ClientModule from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

/*
 * Next 15 draws with its own copy of React, not the one in package.json. When a piece of the page's
 * stream came a moment after its element was started, that copy tried the element again but compared
 * it with its own first child: error 418, and the whole page drawn a second time in the browser.
 * patches/next@15.5.29.patch carries React's own fix (react-dom 19.3). This fails when a Next without
 * the fix comes in; when it passes without the patch, the patch can go.
 */
const load = createRequire(import.meta.url)

afterEach(() => {
  vi.unstubAllEnvs()
  document.body.innerHTML = ''
})

test.each(['production', 'development'])(
  'a child that arrives while the page hydrates changes nothing (%s)',
  async (mode) => {
    vi.stubEnv('NODE_ENV', mode)
    // Next's copies choose their build when they are loaded.
    for (const id of Object.keys(load.cache))
      if (/next[\\/]dist[\\/]compiled[\\/](react|react-dom|scheduler)[\\/]/.test(id))
        delete load.cache[id]
    const React = load('next/dist/compiled/react') as typeof ReactModule
    const { hydrateRoot } = load('next/dist/compiled/react-dom/client') as typeof ClientModule

    const host = document.body.appendChild(document.createElement('div'))
    host.innerHTML = '<div class="page"><header>Top</header></div>'
    const drawn = host.querySelector('header')
    let adopted: Element | null = null
    const header = React.createElement('header', { ref: (el) => void (adopted ??= el) }, 'Top')
    // A piece of Next's stream: it stands in its parent's children, so the parent waits for it, and
    // it says when it is there.
    const piece = Object.assign(Promise.resolve({ default: header as never }), {
      status: 'pending',
    })
    void piece.then(() => (piece.status = 'fulfilled'))
    const late = React.lazy(() => piece) as unknown as ReactModule.ReactNode

    const errors: unknown[] = []
    // In a transition, as Next starts it: React may then wait and go on where it was.
    let root: ClientModule.Root | undefined
    React.startTransition(() => {
      root = hydrateRoot(host, React.createElement('div', { className: 'page' }, late), {
        onRecoverableError: (e) => errors.push(e),
      })
    })
    await new Promise((done) => setTimeout(done, 100))

    expect(errors).toEqual([])
    // React took over the server's own element, not a second drawing of it.
    expect(adopted).toBe(drawn)
    expect(host.querySelector('header')).toBe(drawn)
    root?.unmount()
  },
)
