import type { ReactNode } from 'react'
import { Court } from '@/components/brand/Court'
import { sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'
import { sportStyle } from './SportArt'

/**
 * The page opener (ADR 0061): the sport's flat court under a diagonal light, with its players,
 * full-bleed at the top of a page and cut on a slant. The top bar turns transparent and lies over
 * it (styles/hero.css, `body:has([data-hero])`). `kick` is a giant time or word, hidden from
 * screen readers, so the page must also say it in words; it ends before the player.
 */
export function SportHero({
  sport,
  size = 'full',
  kick,
  figures,
  off = false,
  className,
  children,
  ...rest
}: {
  /** A sport id; null for no sport in particular. */
  sport: string | null
  size?: 'full' | 'short'
  kick?: ReactNode
  /** One <Player>, or several in a line. */
  figures?: ReactNode
  /** Called off: rain, and the colour gone. */
  off?: boolean
  className?: string
  /** The words and buttons, at the bottom left. */
  children: ReactNode
  'aria-labelledby'?: string
  'aria-label'?: string
}) {
  return (
    <section
      {...rest}
      data-hero={sportArt(sport).key}
      data-stage
      data-size={size}
      style={sportStyle(sport)}
      className={cn('hero bleed', off && 'hero-off', className)}
    >
      <Court sport={sport} rain={off} />
      {figures && <div className="hero-figures">{figures}</div>}
      {kick !== undefined && (
        <div className="hero-kick" aria-hidden data-kick>
          {kick}
        </div>
      )}
      <div className="hero-copy">{children}</div>
    </section>
  )
}
