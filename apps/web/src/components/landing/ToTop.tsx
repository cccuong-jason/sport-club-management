import { getTranslations } from 'next-intl/server'
import { ballPicture } from './art'
import { Picture } from './Picture'
import { SceneEffects } from './SceneEffects'

/** Back to the first screen: a ball on its way up (styles/landing/to-top.css, effects/to-top.ts shows it). */
export async function ToTop() {
  const t = await getTranslations('Landing')
  return (
    <>
      <a id="to-top" href="#landing-title" className="lp-top" aria-label={t('toTop')}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M4 13L12 5L20 13" />
        </svg>
        <Picture art={{ src: ballPicture('football'), width: 120, height: 120 }} />
      </a>
      <SceneEffects section="to-top" />
    </>
  )
}
