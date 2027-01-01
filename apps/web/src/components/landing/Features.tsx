import { getLocale, getTranslations } from 'next-intl/server'
import { signInHref } from '@/lib/finder'
import { Picture } from './Picture'
import { SceneEffects } from './SceneEffects'
import { KIT, placeArt, screenArt } from './story-art'

const FEATURES = [
  { id: 'find', sport: 'football', to: null },
  { id: 'create', sport: 'pickleball', to: '/games/new' },
  { id: 'calendar', sport: 'basketball', to: '/games/mine' },
  { id: 'team', sport: 'volleyball', to: '/teams' },
] as const

/**
 * What the app does, in four panels (ADR 0081; styles/landing/features.css, motion in effects/features.ts): the
 * scroll opens the next one while the last one closes. Still, all four stand open. The screens are this app's.
 */
export async function Features() {
  const [t, locale] = await Promise.all([getTranslations('Landing'), getLocale()])
  return (
    <section id="features" className="lp-section lp-features" aria-labelledby="features-title">
      <div className="lp-hold">
        <div className="lp-crowd" aria-hidden />
        <h2 id="features-title">{t('features.title')}</h2>
        <ul>
          {FEATURES.map(({ id, sport, to }) => (
            <li key={id} id={`feature-${id}`} data-door={id}>
              <div className="lp-place" aria-hidden>
                <Picture art={placeArt(sport)} sizes="(max-width: 56.25em) 110vw, 40vw" />
                <i />
              </div>
              <Picture art={KIT[id]} sizes="(max-width: 56.25em) 240px, 480px" className="lp-kit" />
              <h3>
                <a href={`#feature-${id}`}>{t(`features.${id}.title`)}</a>
              </h3>
              <div className="lp-phone">
                <Picture
                  art={screenArt(id, locale)}
                  alt={t('features.screen', { feature: t(`features.${id}.title`) })}
                />
              </div>
              <div className="lp-more">
                <p>{t(`features.${id}.body`)}</p>
                <a
                  className="lp-btn"
                  href={to ? signInHref(locale, to) : `/${locale}#city`}
                  data-follows={id === 'create' ? 'new' : id === 'find' ? 'choices' : undefined}
                >
                  {t(`features.${id}.cta`)}
                </a>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <SceneEffects section="features" />
    </section>
  )
}
