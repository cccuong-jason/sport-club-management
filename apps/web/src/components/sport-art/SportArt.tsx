/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { CSSProperties, ReactNode } from 'react'
import { sportArt, sportColors } from '@/lib/sport-art'
import { cn } from '@/lib/utils'

/*
 * The renders on a page (DESIGN.md section 9; CSS in styles/sport-art.css). Server-friendly
 * markup: a picture is decoration (empty alt), the sport is always named in text beside it, and
 * the scrim under white text is mixed from the sport's own hue (`--k`).
 *
 *   SportBall   the ball alone
 *   SportCourt  the empty court with its curved lower edge, across the top of a card
 *   SportTile   a small picture with a name on it
 */

/** A sport's colours (`--k`, `--tint`, `--deep`, `--tone`) on any element that needs them. */
export const sportStyle = (sport: string | null) => sportColors(sport) as CSSProperties

/**
 * The ball alone. `size` is its box in CSS pixels (the ball keeps its shape inside); a sport
 * without its own render shows nothing.
 */
export function SportBall({
  sport,
  size,
  onCard = false,
  className,
}: {
  sport: string | null
  size: number
  /** At its place on a game card, where the camera saw it. */
  onCard?: boolean
  className?: string
}) {
  const { ball } = sportArt(sport)
  if (!ball) return null
  return (
    <img
      src={ball.small}
      srcSet={ball.srcSet}
      sizes={`${size}px`}
      width={size}
      height={size}
      alt=""
      loading="lazy"
      decoding="async"
      style={onCard ? { right: ball.onCard[0], top: ball.onCard[1] } : undefined}
      // No `cn`: it would bring tailwind-merge to the landing page (ADR 0063).
      className={className ? `sport-ball ${className}` : 'sport-ball'}
    />
  )
}

/** The empty court across the top of a card, under a shade for the white words on it. */
export function SportCourt({ sport }: { sport: string | null }) {
  const { court } = sportArt(sport)
  return (
    <span className="sport-court" aria-hidden>
      {court && (
        <img
          src={court.src}
          srcSet={court.srcSet}
          sizes="430px"
          width={court.width}
          height={court.height}
          alt=""
          loading="lazy"
          decoding="async"
        />
      )}
    </span>
  )
}

/** The render cropped to its ball, to fill a small positioned parent. */
export function ThumbArt({ sport }: { sport: string | null }) {
  const { key, thumb } = sportArt(sport)
  return (
    <span className="thumb-art" data-art={key} aria-hidden>
      <img src={thumb} width={400} height={522} alt="" loading="lazy" decoding="async" />
    </span>
  )
}

/** A picture with a name on it. Phrasing content, so it can sit in a link or a button. */
export function SportTile({
  sport,
  large = false,
  className,
  children,
}: {
  sport: string | null
  large?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      style={sportStyle(sport)}
      data-large={large || undefined}
      className={cn('sport-tile', className)}
    >
      <ThumbArt sport={sport} />
      <span className="sport-tile-text">{children}</span>
    </span>
  )
}
