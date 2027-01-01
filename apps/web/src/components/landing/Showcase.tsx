import { getLocale, getTranslations } from 'next-intl/server'
import { signInHref } from '@/lib/finder'
import { Lines } from './Lines'
import { Picture } from './Picture'
import { SceneEffects } from './SceneEffects'
import { PHOTOS, screenArt } from './story-art'

type Tile = { screen: Parameters<typeof screenArt>[0] } | { photo: keyof typeof PHOTOS }

const COLUMNS: Tile[][] = [
  [{ screen: 'find' }, { photo: 'top' }, { screen: 'when' }, { photo: 'pickle' }],
  [{ screen: 'home' }, { photo: 'bad' }, { screen: 'calendar' }, { photo: 'net' }],
  [{ photo: 'futsal' }, { screen: 'create' }, { photo: 'hall' }, { screen: 'card' }],
  [{ screen: 'team' }, { photo: 'clay' }, { screen: 'map' }, { photo: 'volley' }],
]

/**
 * A leaning wall of the app's own screens, with venue photographs between them (ADR 0081; styles/landing/showcase.css,
 * motion in effects/showcase.ts). Still, it is a full wall, and the button that stops it is not there.
 */
export async function Showcase() {
  const [t, tBrand, locale] = await Promise.all([
    getTranslations('Landing.showcase'),
    getTranslations('Brand'),
    getLocale(),
  ])
  const brand = tBrand('name')
  return (
    <section id="showcase" className="lp-section lp-showcase" aria-labelledby="showcase-title">
      <div className="lp-say">
        <h2 id="showcase-title">
          <Lines text={t('title')} />
        </h2>
        <p>{t('body')}</p>
        <a href={signInHref(locale, '/home')} className="lp-btn" data-tone="main">
          {t('cta', { brand })}
        </a>
      </div>
      <div className="lp-wall" role="img" aria-label={t('screens', { brand })}>
        <div>
          {COLUMNS.map((tiles, i) => (
            <div key={i} className="lp-column">
              {tiles.map((tile) =>
                'screen' in tile ? (
                  <Picture key={tile.screen} art={screenArt(tile.screen, locale)} />
                ) : (
                  <Picture
                    key={tile.photo}
                    art={PHOTOS[tile.photo]}
                    sizes="(max-width: 56.25em) 260px, max(200px, 17vw)"
                    className="lp-print"
                  />
                ),
              )}
            </div>
          ))}
        </div>
      </div>
      <button type="button" className="lp-stop" aria-label={t('stop')} aria-pressed={false} hidden>
        <i aria-hidden />
      </button>
      <SceneEffects section="showcase" />
    </section>
  )
}
