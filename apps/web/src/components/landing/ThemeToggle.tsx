'use client'

import { useTheme } from 'next-themes'
import type { ReactNode } from 'react'

/** Light or dark. The server draws both icons, so their code stays off the landing page; CSS shows one. */
export function ThemeToggle({ label, children }: { label: string; children?: ReactNode }) {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      className="btn btn-secondary size-11 min-h-11 p-0"
    >
      {children}
    </button>
  )
}
