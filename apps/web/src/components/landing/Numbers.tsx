import { getLocale, getTranslations } from 'next-intl/server'
import { landingNumbers } from '@/lib/landing-numbers'
import { loadLandingStats } from '@/lib/server/landing'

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
            <b>{format.format(value)}</b> <span>{t(id)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
