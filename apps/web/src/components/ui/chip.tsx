import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/*
 * Chip and Badge (DESIGN.md section 9, ADR 0059; CSS in styles/match.css). Plain markup with its
 * words passed in: no client code and no translations, so any page can draw them.
 *
 *   Chip   a fact in one to three words behind an icon. It replaces a sentence and never repeats
 *          one. At most three facts on a card, besides the format and the players needed. Leave a
 *          chip out when its data is missing. It is not a button and must not look like one.
 *   Badge  a small number on a ball, a kick-off time or the bell. What it counts must also be
 *          said in words: beside it, or in the label of the control it sits on.
 */

/** `warn` needs the viewer, or one player only is missing; `ok` is confirmed or full. */
export type ChipTone = 'neutral' | 'warn' | 'ok'

export function Chip({
  icon: Icon,
  tone = 'neutral',
  small = false,
  className,
  children,
}: {
  icon: LucideIcon
  tone?: ChipTone
  /** 30px high, the words in the sport's colour: on a picture or beside a time. */
  small?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span data-chip={tone} data-small={small || undefined} className={cn('fact-chip', className)}>
      <Icon aria-hidden />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  )
}

/** Chips side by side; they wrap. */
export function Chips({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cn('fact-chips', className)}>{children}</span>
}

export type BadgeTone = 'warn' | 'ok' | 'soft' | 'ink'

export function Badge({
  tone = 'warn',
  small = false,
  className,
  children,
}: {
  /** `soft` on the page, `ink` when the thing it counts is chosen. */
  tone?: BadgeTone
  /** On the bell or on a time. */
  small?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      data-badge={tone}
      data-small={small || undefined}
      className={cn('count-badge', className)}
    >
      {children}
    </span>
  )
}
