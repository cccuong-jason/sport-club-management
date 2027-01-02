/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
import type { CSSProperties } from 'react'
import type { Art } from './story-art'

/** A decorative picture of the landing's story: lazy, with its size, the smaller file where that is enough. */
export function Picture({
  art,
  sizes,
  className,
  alt = '',
  style,
  ...data
}: {
  art: Art
  sizes?: string
  className?: string
  alt?: string
  style?: CSSProperties
  'data-who'?: string
}) {
  return (
    <img
      {...data}
      src={art.src}
      srcSet={art.srcSet}
      sizes={art.srcSet && sizes}
      width={art.width}
      height={art.height}
      alt={alt}
      className={className}
      style={style}
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  )
}

/** Light that falls from above, and the people on the stands. Decoration. */
export function Stands({ beams = true }: { beams?: boolean }) {
  return (
    <>
      <div className="lp-crowd" aria-hidden />
      {beams && (
        <svg className="lp-beams" viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden>
          <path d="M1500 -60L1180 1180H1620Z" />
          <path d="M420 -60L60 1180H560Z" />
          <path d="M980 -60L760 1180H1260Z" />
        </svg>
      )}
    </>
  )
}
