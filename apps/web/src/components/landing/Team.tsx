import { getLocale, getTranslations } from 'next-intl/server'
import { signInHref } from '@/lib/finder'
import { Lines } from './Lines'
import { Picture } from './Picture'
import { Plate } from './Scene'
import { ShownGame } from './ShownGame'
import { PITCH, pitchPicture, TEAM, YOU } from './story-art'

/**
 * A team one player short, and then complete (ADR 0081; styles/landing/team.css, motion in effects/journey.ts).
 * Still, it is the whole team. Time and place are those of a game with exactly one place left, or are not there.
 */
export async function Team() {
  const [t, locale] = await Promise.all([getTranslations('Landing'), getLocale()])
  return (
    <section id="team" className="lp-section lp-team" aria-labelledby="team-title">
      <div className="lp-hold">
        <div className="lp-scene" aria-hidden>
          <div className="lp-stage">
            <Plate picture={pitchPicture} size={PITCH} lazy />
            <div className="lp-crowd" />
            <div className="lp-squad">
              <Picture art={TEAM} sizes="(max-width: 56.25em) 110vw, 80vw" />
              <Picture art={YOU.m} data-who="m" />
              <Picture art={YOU.w} data-who="w" />
            </div>
          </div>
        </div>
        <div className="lp-flash" aria-hidden />
        <div className="lp-say">
          <h2 id="team-title">
            <span data-when="short">
              <Lines text={t('team.short')} />
            </span>
            <span data-when="full">
              <Lines text={t('team.full')} />
            </span>
          </h2>
          <ShownGame />
          <div className="lp-leads">
            <p className="lp-lead" data-when="short">
              {t('team.shortBody')}
            </p>
            <p className="lp-lead" data-when="full">
              {t('team.fullBody')}
            </p>
          </div>
          <a href={signInHref(locale, '/games/new')} data-follows="new" className="lp-btn">
            {t('nav.create')}
          </a>
        </div>
      </div>
    </section>
  )
}
