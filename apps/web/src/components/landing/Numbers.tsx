/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
import { getLocale, getTranslations } from 'next-intl/server'
import { landingNumbers, type LandingNumber } from '@/lib/landing-numbers'
import { loadLandingStats } from '@/lib/server/landing'
import { ballPicture } from './art'

const PICTURE: Record<LandingNumber['id'], string> = {
  games: '/states/votes-small.v1.webp',
  provinces: '/states/search-small.v1.webp',
  sports: ballPicture('football'),
  venues: '/states/place-small.v1.webp',
}

/** Three numbers of the whole product on the changing room's scoreboard (ADR 0085; styles/landing/numbers.css). */
export async function Numbers() {
  const [t, tBrand, locale, stats] = await Promise.all([
    getTranslations('Landing.numbers'),
    getTranslations('Brand'),
    getLocale(),
    loadLandingStats(),
  ])
  const format = new Intl.NumberFormat(locale)
  return (
    <div className="lp-board">
      <p id="numbers">{t('label', { brand: tBrand('name') })}</p>
      <ul aria-labelledby="numbers">
        {landingNumbers(stats).map(({ id, value }) => (
          <li key={id} data-number={id}>
            <img
              src={PICTURE[id]}
              alt=""
              width={64}
              height={64}
              decoding="async"
              fetchPriority="low"
            />
            <b>{format.format(value)}</b> <span>{t(id)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
