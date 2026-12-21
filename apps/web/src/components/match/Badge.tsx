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
 *   hot   starts within hours, closing soon                         amber, a sticker on cards
 *   info  news (a new post, rotating)                               blue
 *   fit   fits you (your level, beginners welcome)                  lime
 *   mute  state and facts (full, waitlist, locked, amenities...)    neutral
 *
 * Two surfaces. On the page (`Badge`), tinted tones keep the label in the foreground colour and
 * carry the meaning in the tint and the icon (coloured text on a tint fails AA in the light
 * theme). On a match card's night surface (`NightBadge`, DESIGN.md section 9) the label and a
 * glowing outline take the tone; three high-salience states become stickers instead.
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

/** Sticker papers: closing soon (sun), last places (mint), new (paper). Ink text on all three. */
export type Sticker = 'sun' | 'mint' | 'paper'
const STICKER: Record<Sticker, string> = {
  sun: 'bg-sticker-sun',
  mint: 'bg-sticker-mint',
  paper: 'bg-sticker-paper',
}
const TILT: Record<Sticker, string> = { sun: '-3deg', mint: '2deg', paper: '-2deg' }

export function NightBadge({
  tone,
  icon,
  sticker,
  pulse = false,
  className,
  children,
}: {
  tone: BadgeTone
  icon?: MaterialSymbol
  /** High-salience states only: closing soon, last places, new. */
  sticker?: Sticker
  /** The closing-soon sticker breathes (off under reduced motion). */
  pulse?: boolean
  className?: string
  children: ReactNode
}) {
  const style = (sticker
    ? { '--fl-tilt': TILT[sticker] }
    : { '--fl-tone': NIGHT_TONE[tone] }) as unknown as CSSProperties
  return (
    <span
      style={style}
      className={cn(
        'inline-flex h-[1.375rem] max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-[0.2rem] px-1.5 text-[0.6875rem] font-bold leading-none',
        sticker
          ? cn(
              'fl-sticker fl-caps tracking-[0.06em] text-sticker-ink',
              STICKER[sticker],
              pulse && 'fl-pulse-soon',
            )
          : 'fl-chip',
        className,
      )}
    >
      {icon && <Icon name={icon} className="size-3.5" />}
      <span className="truncate">{children}</span>
    </span>
  )
}
