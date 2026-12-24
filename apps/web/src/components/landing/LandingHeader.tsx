import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'
import { Logo } from '@/components/brand/Logo'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'

/** The top bar over the landing hero (styles/shell.css): brand, language, sign in. */
export async function LandingHeader() {
  const t = await getTranslations('Landing')
  const locale = await getLocale()
  const tBrand = await getTranslations('Brand')
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="topbar-inner">
          <Link href={`/${locale}`} className="topbar-brand">
            <Logo name={tBrand('name')} />
          </Link>
          <LanguageSwitcher />
          <Link href={`/${locale}/sign-in`} className="topbar-link">
            {t('signIn')}
          </Link>
        </div>
      </div>
    </header>
  )
}
