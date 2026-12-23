/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { CSSProperties, ReactNode } from 'react'
import { scrim, sportArt } from '@/lib/sport-art'
import { cn } from '@/lib/utils'
import { RollIn } from './RollIn'

/*
 * The renders on a page (DESIGN.md section 9; CSS in styles/sport-art.css). Server-friendly
 * markup: a picture is decoration (empty alt), the sport is always named in text beside it, and
 * the scrim under white text is mixed from the sport's own hue (`--k`).
 *
 *   SportHero   the page opener: the wide render, an optional giant word or time behind the ball
 *   CardArt     fills a positioned parent with the upright render and its scrims (a poster)
 *   SportTile   a small picture with a name on it
 *   SportBand   a wide row with the ball on the right
 */

/** The `--k` of a sport on any element that needs it. */
export const sportStyle = (sport: string | null) => scrim(sport) as CSSProperties

function HeroPicture({ sport, className }: { sport: string | null; className?: string }) {
  const { hero } = sportArt(sport)
  return (
    <picture>
      <source media="(max-width: 760px)" srcSet={hero.small} />
      <img
        src={hero.src}
        srcSet={hero.srcSet}
        sizes="max(100vw, 1330px)"
        width={hero.width}
        height={hero.height}
        alt=""
        fetchPriority="high"
        decoding="async"
        className={className}
      />
    </picture>
  )
}

/**
 * The page opener. Full-bleed at the top of a page; the top bar turns transparent and lies over
 * it (styles/sport-art.css, `body:has([data-hero])`). `kick` is a giant time or word that the
 * ball may partly cover, so the page must also say it in words.
 */
export function SportHero({
  sport,
  size = 'full',
  kick,
  roll = false,
  className,
  children,
  ...rest
}: {
  /** A sport id; null for the picture with every ball. */
  sport: string | null
  size?: 'full' | 'short'
  kick?: ReactNode
  /** Let the ball roll in where the sport has the film and the device wants it. */
  roll?: boolean
  className?: string
  /** The words and buttons, at the bottom left. */
  children: ReactNode
  'aria-labelledby'?: string
  'aria-label'?: string
}) {
  const art = sportArt(sport)
  return (
    <section
      {...rest}
      data-hero={art.key}
      data-size={size}
      style={sportStyle(sport)}
      className={cn('hero bleed', className)}
    >
      <div className="hero-scene">
        <HeroPicture sport={sport} />
        {roll && art.roll && <RollIn src={art.roll} />}
      </div>
      <div className="hero-shade" />
      {kick !== undefined && (
        <div className="hero-kick" aria-hidden data-kick>
          {kick}
        </div>
      )}
      {kick !== undefined && art.front && (
        <div className="hero-scene hero-front" style={{ '--front': art.front } as CSSProperties}>
          <HeroPicture sport={sport} />
        </div>
      )}
      <div className="hero-copy">{children}</div>
    </section>
  )
}

/** The upright render and its scrims; the parent is positioned and sets `sportStyle`. */
export function CardArt({ sport }: { sport: string | null }) {
  const { card } = sportArt(sport)
  return (
    <span className="card-art" aria-hidden>
      <img
        src={card.src}
        srcSet={card.srcSet}
        sizes="(max-width: 760px) 412px, 420px"
        width={card.width}
        height={card.height}
        alt=""
        loading="lazy"
        decoding="async"
      />
    </span>
  )
}

/** The render cropped to its ball, to fill a small positioned parent. */
export function ThumbArt({ sport }: { sport: string | null }) {
  const { key, card } = sportArt(sport)
  return (
    <span className="thumb-art" data-art={key} aria-hidden>
      <img src={card.small} width={400} height={522} alt="" loading="lazy" decoding="async" />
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

/** A wide row: the words on the sport's hue, the ball on the right. */
export function SportBand({
  sport,
  className,
  children,
}: {
  sport: string | null
  className?: string
  children: ReactNode
}) {
  const { hero } = sportArt(sport)
  return (
    <div style={sportStyle(sport)} className={cn('sport-band', className)}>
      <img src={hero.small} alt="" width={1280} height={578} loading="lazy" decoding="async" />
      {children}
    </div>
  )
}
