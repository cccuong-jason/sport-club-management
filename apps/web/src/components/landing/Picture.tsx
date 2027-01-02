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

/** Three lights, each in its own box (styles/landing/story.css). */
const BEAMS = ['M72.7 0L0 100H100Z', 'M72 0L0 100H100Z', 'M44 0L0 100H100Z'] as const

/** Light that falls from above, and the people on the stands. Decoration. */
export function Stands({ beams = true }: { beams?: boolean }) {
  return (
    <>
      <div className="lp-crowd" aria-hidden />
      {beams && (
        <div className="lp-beams" aria-hidden>
          {BEAMS.map((d) => (
            // A picture each, so that the browser only slants it and never draws it again.
            <svg key={d} viewBox="0 0 100 100" preserveAspectRatio="none">
              <path d={d} />
            </svg>
          ))}
        </div>
      )}
    </>
  )
}
