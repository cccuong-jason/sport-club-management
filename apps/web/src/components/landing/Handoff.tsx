import { getTranslations } from 'next-intl/server'
import { FINDER_SPORTS } from '@/lib/finder'
import { Lines } from './Lines'
import { SceneEffects } from './SceneEffects'

const JOBS = ['ask', 'count', 'venue', 'standIn', 'paid'] as const

/**
 * Five jobs of whoever gathers a game, done by the app, and then eight sports to play (ADR 0084; styles/landing/handoff.css,
 * motion in effects/handoff.ts). What the picture says is here as text: it is all there is without JavaScript, and
 * what a screen reader gets; neither title comes or goes for it while the picture moves.
 */
export async function Handoff() {
  const [t, tBrand, tSports] = await Promise.all([
    getTranslations('Landing.handoff'),
    getTranslations('Brand'),
    getTranslations('Sports'),
  ])
  const brand = tBrand('name')
  return (
    <section
      id="handoff"
      className="lp-section lp-handoff"
      aria-labelledby="handoff-title"
      data-tally={t('tally', { brand, n: '{n}' })}
      data-all={t('all')}
      data-sports={FINDER_SPORTS.map((id) => tSports(id)).join('|')}
    >
      <div className="lp-say">
        <h2 id="handoff-title">
          <Lines text={t('title')} />
        </h2>
        <p className="lp-lead">{t('body', { brand })}</p>
        <ul className="lp-pairs">
          {JOBS.map((id) => (
            <li key={id}>
              <b>{t(`jobs.${id}`)}</b>
              {': '}
              <span>{t(`done.${id}`)}</span>
            </li>
          ))}
        </ul>
        <p className="lp-then">
          <Lines text={t('then')} />
        </p>
      </div>
      <button type="button" className="lp-stop" aria-label={t('stop')} aria-pressed={false} hidden>
        <i aria-hidden />
      </button>
      <SceneEffects section="handoff" />
    </section>
  )
}
