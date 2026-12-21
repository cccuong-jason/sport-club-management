import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import type { MaterialSymbol } from '@/components/icons/material-symbols'
import { cn } from '@/lib/utils'

/**
 * Badge tones by meaning (ADR 0051), tokens only. Tinted tones keep the label in the foreground
 * colour and carry the meaning in the tint and the icon (coloured text on a tint fails AA in the
 * light theme); the two calls to action are solid.
 *
 *   ok    trust (verified venue, reliable team, deposit paid)       green
 *   gold  standing (long-standing host)                             band-5 gold
 *   warn  places running out (places left, almost full)             amber
 *   bad   cancelled                                                 coral
 *   hot   starts within hours                                       solid amber (coral is errors only)
 *   info  news (a new post, rotating)                               blue
 *   fit   fits you (your level, beginners welcome)                  solid lime
 *   mute  state and facts (full, waitlist, locked, amenities...)    neutral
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

/**
 * On a sport-coloured strip every tone but the solid ones becomes a dark tint with white text: a
 * light tint would lift the strip's lightest colour (pickleball) under 4.5:1.
 */
const BAND_TINT = 'bg-stadium/30 text-family-foreground'
const ON_BAND: Record<BadgeTone, string> = {
  ...TONE,
  ok: BAND_TINT,
  gold: BAND_TINT,
  warn: BAND_TINT,
  bad: BAND_TINT,
  info: BAND_TINT,
  mute: BAND_TINT,
}

export function Badge({
  tone,
  icon,
  onBand = false,
  className,
  children,
}: {
  tone: BadgeTone
  icon?: MaterialSymbol
  onBand?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded px-1.5 text-xs font-semibold',
        (onBand ? ON_BAND : TONE)[tone],
        className,
      )}
    >
      {icon && <Icon name={icon} className="size-3.5" />}
      <span className="truncate">{children}</span>
    </span>
  )
}
