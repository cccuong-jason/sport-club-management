import { getTranslations } from 'next-intl/server'
import { SHIRT } from '@/components/brand/logo-markup'
import { SceneEffects } from './SceneEffects'

/** Back to the first screen: the logo's jersey with an arrow on it (styles/landing/to-top.css, effects/to-top.ts). */
export async function ToTop() {
  const t = await getTranslations('Landing')
  return (
    <>
      <a id="to-top" href="#landing-title" className="lp-top" aria-label={t('toTop')}>
        <svg viewBox="-10 -8 120 120" aria-hidden>
          <path d={SHIRT} />
          <path d={SHIRT} />
          <path d="M50 80V44M35 58L50 43L65 58" />
        </svg>
      </a>
      <SceneEffects section="to-top" />
    </>
  )
}
