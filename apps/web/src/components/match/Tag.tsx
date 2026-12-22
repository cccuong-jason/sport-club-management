import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Status colours, by meaning (DESIGN.md section 9): `ok` fits or confirmed, `warn` closing soon
 * or to do, `bad` cancelled, `mute` everything that is only a fact.
 */
export type Tone = 'ok' | 'warn' | 'bad' | 'mute'

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success',
  warn: 'text-warning',
  bad: 'text-danger',
  mute: 'text-muted-foreground',
}
const TONE: Record<Tone, string> = {
  ok: 'bg-success/10 text-success',
  warn: 'bg-warning/10 text-warning',
  bad: 'bg-danger/[0.06] text-danger',
  mute: 'bg-surface-strong text-foreground',
}

/** A status as a flat rectangle; `dot` adds a blinking square (still under reduced motion). */
export function Tag({
  tone,
  dot = false,
  className,
  children,
}: {
  tone: Tone
  dot?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      data-tone={tone}
      className={cn(
        'caps inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-[0.8125rem] leading-none',
        TONE[tone],
        className,
      )}
    >
      {dot && <span aria-hidden data-dot className="blink size-1.5 shrink-0 bg-current" />}
      <span className="truncate">{children}</span>
    </span>
  )
}
