import type { CSSProperties, ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { cn } from '@/lib/utils'

/**
 * Badge tones by meaning (ADR 0051), tokens only.
 *
 *   ok    trust (verified venue, reliable team, deposit paid)       green
 *   gold  standing (long-standing host)                             gold
 *   warn  places running out (places left, almost full)             amber
 *   bad   cancelled                                                 coral
 *   hot   closing soon                                              amber, a pulsing dot on cards
 *   info  news (rotating)                                           blue
 *   fit   fits you, players missing, locked in                      lime
 *   mute  state and facts (full, waitlist, locked, amenities...)    neutral
 *
 * Two surfaces. On the page (`Badge`), tinted tones keep the label in the foreground colour and
 * carry the meaning in the tint and the icon (coloured text on a tint fails AA in the light
 * theme). On a match card's night surface (`NightBadge`, DESIGN.md section 9) the label and a
 * tint take the tone.
 */
export type BadgeTone = 'ok' | 'gold' | 'warn' | 'bad' | 'hot' | 'info' | 'fit' | 'mute'

const TONE: Record<BadgeTone, string> = {
  ok: 'bg-success/15 text-foreground [&>svg]:text-success',
  gold: 'bg-band-5/20 text-foreground [&>svg]:text-warning',
  warn: 'bg-warning/15 text-foreground [&>svg]:text-warning',
  bad: 'bg-danger/15 text-foreground [&>svg]:text-danger',
  hot: 'bg-warning text-stadium',
  info: 'bg-info/15 text-foreground [&>svg]:text-info',
  fit: 'bg-action text-action-foreground',
  mute: 'bg-muted text-foreground [&>svg]:text-muted-foreground',
}

export function Badge({
  tone,
  icon,
  className,
  children,
}: {
  tone: BadgeTone
  icon?: MaterialSymbol
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 text-xs font-semibold',
        TONE[tone],
        className,
      )}
    >
      {icon && <Icon name={icon} className="size-3.5" />}
      <span className="truncate">{children}</span>
    </span>
  )
}

/** The glow colour of each tone on the night surface (all >= 7:1 on --night-raised). */
const NIGHT_TONE: Record<BadgeTone, string> = {
  ok: 'var(--glow-ok)',
  gold: 'var(--glow-gold)',
  warn: 'var(--glow-warn)',
  bad: 'var(--glow-bad)',
  hot: 'var(--glow-warn)',
  info: 'var(--glow-info)',
  fit: 'var(--signal)',
  mute: 'var(--night-muted)',
}

/**
 * The one status on a match card's night surface (card v3): a straight filled pill, the tone's
 * glow as text on a tint of it. Closing soon carries a dot that pulses (a still dot under
 * reduced motion); nothing on a card tilts.
 */
export function NightBadge({
  tone,
  icon,
  dot = false,
  className,
  children,
}: {
  tone: BadgeTone
  icon?: MaterialSymbol
  /** A pulsing dot before the words: closing soon. */
  dot?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      style={{ '--fl-tone': NIGHT_TONE[tone] } as unknown as CSSProperties}
      className={cn(
        'fl-chip inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-semibold leading-none',
        className,
      )}
      data-tone={tone}
    >
      {dot && <span aria-hidden className="fl-dot size-[0.4375rem] shrink-0 rounded-full" />}
      {icon && <Icon name={icon} className="size-3.5" />}
      <span className="truncate">{children}</span>
    </span>
  )
}
