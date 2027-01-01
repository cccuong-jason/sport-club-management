import { getLocale, getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { routing } from '@/i18n/locales'
import {
  choicesQuery,
  newGameQuery,
  NO_CHOICES,
  signInHref,
  welcomeHref,
  type Choices,
} from '@/lib/finder'
import { Menu } from './Menu'

/**
 * The landing's top bar on every width (ADR 0081): logo, menu, the two languages as one block, sign in. What
 * needs an account goes through sign-in and comes back to its page. `data-follows` marks the links
 * that the finder keeps up to date with what was chosen.
 */
export async function LandingHeader({ choices = NO_CHOICES }: { choices?: Choices }) {
  const [t, tBrand, tLanguage, locale] = await Promise.all([
    getTranslations('Landing'),
    getTranslations('Brand'),
    getTranslations('Shell.language'),
    getLocale(),
  ])
  const query = choicesQuery(choices)
  const links = (
    <>
      <a href={`/${locale}${query}#city`} data-follows="choices">
        {t('nav.find')}
      </a>
      <a href={signInHref(locale, '/venues')}>{t('nav.map')}</a>
      <a href={signInHref(locale, `/games/new${newGameQuery(choices)}`)} data-follows="new">
        {t('nav.create')}
      </a>
      <a href={signInHref(locale, '/teams')}>{t('nav.teams')}</a>
    </>
  )
  const languages = (
    <div className="lp-lang" role="group" aria-label={tLanguage('label')}>
      {routing.locales.map((l) => (
        <a
          key={l}
          href={`/${l}${query}`}
          lang={l}
          hrefLang={l}
          data-follows="choices"
          aria-current={locale === l || undefined}
        >
          <span aria-hidden>{l.toUpperCase()}</span>
          <span className="sr-only">{tLanguage(l)}</span>
        </a>
      ))}
    </div>
  )
  const logo = (
    // A plain link: a fresh page, without what was chosen.
    <a href={`/${locale}`} className="lp-logo">
      <Logo name={tBrand('name')} />
    </a>
  )
  const signIn = (
    <a href={welcomeHref(locale, choices, 'sign-in')} data-follows="sign-in" className="lp-btn">
      {t('signIn')}
    </a>
  )
  return (
    <header className="lp-head">
      {logo}
      <nav aria-label={t('nav.label')}>{links}</nav>
      {languages}
      {signIn}
      <Menu
        label={t('nav.label')}
        open={t('nav.open')}
        close={t('nav.close')}
        bar={
          <>
            {logo}
            {signIn}
          </>
        }
      >
        <nav aria-label={t('nav.label')}>{links}</nav>
        {languages}
      </Menu>
    </header>
  )
}
