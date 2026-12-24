import { getLocale, getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'

/** The top bar over the landing hero (styles/shell.css): brand, language, sign in. */
export async function LandingHeader({ query = '' }: { query?: string }) {
  const t = await getTranslations('Landing')
  const locale = await getLocale()
  const tBrand = await getTranslations('Brand')
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="topbar-inner">
          {/* A plain link: a fresh page, without what was chosen. */}
          <a href={`/${locale}`} className="topbar-brand">
            <Logo name={tBrand('name')} />
          </a>
          <LanguageSwitcher query={query} />
          <a href={`/${locale}/sign-in`} className="topbar-link">
            {t('signIn')}
          </a>
        </div>
      </div>
    </header>
  )
}
