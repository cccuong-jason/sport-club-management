/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable; next/image would add client JS and a resize step for nothing */
import type { CSSProperties, ReactNode } from 'react'
import { preload } from 'react-dom'
import { sportArt, sportColors } from '@/lib/sport-art'
import { cn } from '@/lib/utils'
import { RollIn } from './RollIn'

/*
 * The renders on a page (DESIGN.md section 9; CSS in styles/sport-art.css). Server-friendly
 * markup: a picture is decoration (empty alt), the sport is always named in text beside it, and
 * the scrim under white text is mixed from the sport's own hue (`--k`).
 *
 *   SportHero   the page opener: the wide render, an optional giant word or time beside the ball
 *   SportBall   the ball alone
 *   SportCourt  the empty court with its curved lower edge, across the top of a card
 *   SportTile   a small picture with a name on it
 *   SportBand   a wide row with the ball on the right
 */

/** A sport's colours (`--k`, `--tint`, `--deep`, `--tone`) on any element that needs them. */
export const sportStyle = (sport: string | null) => sportColors(sport) as CSSProperties

const PHONE = '(max-width: 480px)'
const HERO_SIZES = 'max(100vw, 1330px)'

function HeroPicture({ sport, className }: { sport: string | null; className?: string }) {
  const { hero } = sportArt(sport)
  const { files } = hero
  if (files) {
    // Asked for in the response's own headers, before the page is read; a browser without AVIF
    // skips these and takes the WebP below.
    preload(files.phone.avif, {
      as: 'image',
      type: 'image/avif',
      media: PHONE,
      fetchPriority: 'high',
    })
  }
  return (
    <picture data-crop={files ? '' : undefined}>
      {files && (
        <>
          <source media={PHONE} type="image/avif" srcSet={files.phone.avif} />
          <source media={PHONE} srcSet={files.phone.webp} />
          <source type="image/avif" srcSet={files.avifSet} sizes={HERO_SIZES} />
        </>
      )}
      <source media="(max-width: 760px)" srcSet={hero.small} />
      <img
        src={hero.src}
        srcSet={hero.srcSet}
        sizes={HERO_SIZES}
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
 * it (styles/sport-art.css, `body:has([data-hero])`). `kick` is a giant time or word, hidden
 * from screen readers, so the page must also say it in words. A time is sized to end before the
 * ball.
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
      className={cn('sport-ball', className)}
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
