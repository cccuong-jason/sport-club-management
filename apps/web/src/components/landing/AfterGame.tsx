import { getTranslations } from 'next-intl/server'
import { Lines } from './Lines'
import { Picture, Stands } from './Picture'
import { MATES } from './story-art'
import { Strengths } from './Strengths'

/** The product's own strengths for football; the order is the order of the buttons. */
const SKILLS = ['pace', 'passing', 'finishing', 'dribbling', 'defending', 'stamina'] as const

/**
 * What team-mates say after a game (ADR 0076, 0081; styles/landing/after.css). A demonstration: nothing is saved or
 * sent, and no face belongs to a word, as in the product nobody learns who chose what.
 */
export async function AfterGame() {
  const [t, tSkill] = await Promise.all([getTranslations('Landing'), getTranslations('Card.skill')])
  return (
    <section id="after" className="lp-section lp-after" aria-labelledby="after-title">
      {/* From the back to the front; each comes up at its own pace. */}
      <div className="lp-sideline" data-layer="far" aria-hidden />
      <Stands />
      <div className="lp-sideline" data-layer="pitch" aria-hidden />
      <div className="lp-sideline" data-layer="bench" aria-hidden />
      <div className="lp-dusk" aria-hidden />
      <div className="lp-say">
        <h2 id="after-title">
          <Lines text={t('after.title')} />
        </h2>
        <p>{t('after.body')}</p>
        <div className="lp-mates" aria-hidden>
          {MATES.map((art) => (
            <i key={art.src}>
              <Picture art={art} />
            </i>
          ))}
        </div>
      </div>
      <Strengths
        label={t('after.label')}
        you={t('after.you')}
        skills={SKILLS.map((id) => ({ id, label: tSkill(id, { sport: 'football' }) }))}
      />
    </section>
  )
}
