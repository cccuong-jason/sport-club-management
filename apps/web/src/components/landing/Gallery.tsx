import { getTranslations } from 'next-intl/server'
import { Picture } from './Picture'
import { PHOTOS } from './story-art'

const BANDS = [
  ['net', 'top', 'bad', 'tennis'],
  ['hall', 'clay', 'goal', 'green'],
] as const

/**
 * Two bands of venue photographs that pass each other with the scroll (ADR 0081; styles/landing/gallery.css moves them,
 * no code does). They are illustrations, so nothing names them: none is said to be a venue in our list.
 * The wall right below (Showcase) has photographs of its own.
 */
export async function Gallery() {
  const t = await getTranslations('Landing.gallery')
  return (
    <section id="gallery" className="lp-section lp-gallery" aria-labelledby="gallery-title">
      <h2 id="gallery-title">{t('title')}</h2>
      <p className="lp-lead">{t('body')}</p>
      {BANDS.map((names) => (
        <div key={names[0]} className="lp-band" aria-hidden>
          {names.map((name) => (
            <Picture
              key={name}
              art={PHOTOS[name]}
              sizes="(max-width: 56.25em) 370px, max(528px, 37vw)"
            />
          ))}
        </div>
      ))}
    </section>
  )
}
