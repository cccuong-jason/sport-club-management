import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'

/** The top bar over the landing hero (styles/shell.css): brand, language, sign in. */
export function LandingHeader() {
  const t = useTranslations('Landing')
  const locale = useLocale()
  const tBrand = useTranslations('Brand')
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="topbar-inner">
          <Link href={`/${locale}`} className="topbar-brand">
            {tBrand('name')}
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
