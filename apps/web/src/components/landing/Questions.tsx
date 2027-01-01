import { getTranslations } from 'next-intl/server'
import { Lines } from './Lines'
import { Picture } from './Picture'
import { closePicture } from './art'

const QUESTIONS = ['cost', 'alone', 'leave', 'names', 'position', 'where'] as const

/** Questions and answers as native `details` (ADR 0081; styles/landing/questions.css): the browser's own search opens them. */
export async function Questions() {
  const [t, tBrand] = await Promise.all([getTranslations('Landing.faq'), getTranslations('Brand')])
  const brand = tBrand('name')
  return (
    <section id="faq" className="lp-section lp-questions" aria-labelledby="faq-title">
      <div className="lp-gym" aria-hidden />
      <div>
        <h2 id="faq-title">
          <Lines text={t('title')} />
        </h2>
        <Picture
          art={{ src: closePicture('basketball'), width: 800, height: 800 }}
          className="lp-roll"
        />
      </div>
      <div className="lp-answers">
        {QUESTIONS.map((id, i) => (
          <details key={id} name="lp-faq" open={i === 0}>
            <summary>
              {t(`${id}.q`, { brand })}
              <i aria-hidden />
            </summary>
            <p>{t(`${id}.a`, { brand })}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
