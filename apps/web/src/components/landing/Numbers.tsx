/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
import { getLocale, getTranslations } from 'next-intl/server'
import type { CSSProperties } from 'react'
import { FINDER_SPORTS } from '@/lib/finder'
import { landingNumbers, type LandingNumber } from '@/lib/landing-numbers'
import { loadLandingStats } from '@/lib/server/landing'
import { ballPicture } from './art'
import { SceneEffects } from './SceneEffects'

/** Objects of the art pack (public/states): the file, and its size as the small one. */
const OBJECTS = {
  games: ['votes', 274, 320],
  provinces: ['search', 320, 251],
  venues: ['place', 320, 319],
} as const

function Picture({ id }: { id: LandingNumber['id'] }) {
  if (id === 'sports')
    return (
      <span className="lp-balls">
        {FINDER_SPORTS.map((sport) => (
          <img key={sport} src={ballPicture(sport)} alt="" width={60} height={60} loading="lazy" />
        ))}
      </span>
    )
  const [file, width, height] = OBJECTS[id]
  return (
    <img
      src={`/states/${file}-small.v1.webp`}
      srcSet={`/states/${file}-small.v1.webp 1x, /states/${file}.v1.webp 2x`}
      alt=""
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
    />
  )
}

/**
 * Three numbers of the whole product (ADR 0085; styles/landing/numbers.css, motion in effects/numbers.ts). The final
 * numbers are in the page; what counts up is hidden from a screen reader, which gets them once.
 */
export async function Numbers() {
  const [t, locale, stats] = await Promise.all([
    getTranslations('Landing.numbers'),
    getLocale(),
    loadLandingStats(),
  ])
  const format = new Intl.NumberFormat(locale)
  return (
    <section id="numbers" className="lp-section lp-numbers" aria-label={t('label')}>
      <ul>
        {landingNumbers(stats).map(({ id, value }) => {
          const text = format.format(value)
          return (
            <li key={id} data-number={id}>
              <Picture id={id} />
              <p style={{ '--chars': text.length } as CSSProperties}>
                <b>
                  <span className="sr-only">{text}</span>
                  <span aria-hidden data-value={value}>
                    {text}
                  </span>
                </b>{' '}
                <span>{t(id)}</span>
              </p>
            </li>
          )
        })}
      </ul>
      <SceneEffects section="numbers" />
    </section>
  )
}
