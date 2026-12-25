import { getLocale, getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { choicesQuery, NO_CHOICES, welcomeHref, type Choices } from '@/lib/finder'

/** The top bar over the landing hero (styles/shell.css): brand, language, sign in. */
export async function LandingHeader({ choices = NO_CHOICES }: { choices?: Choices }) {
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
          <LanguageSwitcher query={choicesQuery(choices)} />
          <a href={welcomeHref(locale, choices, 'sign-in')} data-sign-in className="topbar-link">
            {t('signIn')}
          </a>
        </div>
      </div>
    </header>
  )
}
