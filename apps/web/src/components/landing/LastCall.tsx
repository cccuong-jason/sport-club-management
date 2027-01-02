import { getLocale, getTranslations } from 'next-intl/server'
import { signInHref } from '@/lib/finder'
import { Lines } from './Lines'
import { Picture, Stands } from './Picture'
import { Plate } from './Scene'
import { LAST, nightPicture, PITCH } from './story-art'

/** The last word: come and play (ADR 0081; styles/landing/last-call.css). */
export async function LastCall() {
  const [t, locale] = await Promise.all([getTranslations('Landing'), getLocale()])
  return (
    <section className="lp-section lp-last" aria-labelledby="last-title">
      <div className="lp-scene" aria-hidden>
        <div className="lp-stage">
          <Plate picture={nightPicture} size={PITCH} lazy />
          <div className="lp-crowd" />
        </div>
      </div>
      <Stands />
      {(['far', 'mid', 'near'] as const).map((row) => (
        <div key={row} className="lp-row" data-row={row} aria-hidden>
          {LAST.filter((p) => p.row === row).map(({ name, row: _, ...art }) => (
            <Picture
              key={name}
              art={art}
              sizes="(max-width: 56.25em) 160px, 400px"
              data-who={name}
            />
          ))}
        </div>
      ))}
      <div className="lp-say">
        <h2 id="last-title">
          <Lines text={t('last.title')} />
        </h2>
        <p>{t('last.body')}</p>
        <div>
          <a href={`/${locale}#city`} data-follows="choices" className="lp-btn" data-tone="main">
            {t('nav.find')}
          </a>
          <a href={signInHref(locale, '/games/new')} data-follows="new" className="lp-btn">
            {t('nav.create')}
          </a>
        </div>
      </div>
    </section>
  )
}
