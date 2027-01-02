import { getLocale, getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { Icon } from '@/components/icons/Icon'
import { LegalLinks } from '@/components/legal/LegalLinks'
import { signInHref } from '@/lib/finder'
import { Languages } from './Languages'
import { ThemeToggle } from './ThemeToggle'

/** The city's roofs against the pitch, with a few lit windows. */
const ROOFS =
  'M0 150V88H71V56H121V83H175V66H214V102H255V40H331V60H388V67H469V83H545V45H599V107H641V59H712V109H795V79H848V76H887V33H957V111H1001V29H1048V83H1133V51H1192V49H1270V88H1318V105H1397V38H1481V150Z'
const WINDOWS =
  '60 107 99 132 80 96 97 100 203 93 226 139 264 75 288 105 364 73 493 136 477 115 487 115 566 95 555 108 614 139 609 120 666 74 656 138 654 122 809 129 821 106 861 104 865 128 931 106 980 132 968 130 1083 116 1219 129 1289 125 1298 117 1337 130 1355 136 1465 78 1408 121'
    .match(/\d+ \d+/g)!
    .map((at) => `M${at}h6v8h-6z`)
    .join('')

/** The way to everything there is (ADR 0081; styles/landing/foot.css). What needs an account goes through sign-in. */
export async function Footer() {
  const [t, tShell, tBrand, locale] = await Promise.all([
    getTranslations('Landing'),
    getTranslations('Shell'),
    getTranslations('Brand'),
    getLocale(),
  ])
  const brand = tBrand('name')
  const [languages, legal] = await Promise.all([Languages({}), LegalLinks({})])
  const inside = (path: string, label: string, follows?: 'new') => (
    <a href={signInHref(locale, path)} data-follows={follows}>
      {label}
    </a>
  )
  return (
    <footer className="lp-foot">
      <svg viewBox="0 0 1440 150" preserveAspectRatio="xMidYMax slice" aria-hidden>
        <path d={ROOFS} />
        <path d={WINDOWS} />
      </svg>
      <div>
        <Logo name={brand} />
        <nav aria-label={t('foot.play')}>
          <h2>{t('foot.play')}</h2>
          <a href={`/${locale}#city`} data-follows="choices">
            {t('nav.find')}
          </a>
          {inside('/games/new', t('nav.create'), 'new')}
          {inside('/games/mine', t('foot.calendar'))}
        </nav>
        <nav aria-label={t('foot.venues')}>
          <h2>{t('foot.venues')}</h2>
          {inside('/venues', t('nav.map'))}
          {inside('/venues/meet', t('foot.meet'))}
        </nav>
        <nav aria-label={t('foot.team')}>
          <h2>{t('foot.team')}</h2>
          {inside('/teams', t('nav.teams'))}
          {inside('/reports/attendance', t('foot.attendance'))}
          {inside('/funds', t('foot.funds'))}
        </nav>
        <nav aria-label={brand}>
          <h2>{brand}</h2>
          {inside('/profile/card', t('foot.card'))}
          <a href="#faq">{t('foot.faq')}</a>
          {legal}
        </nav>
        {languages}
      </div>
      <div>
        <p>
          {t('foot.about', { brand })} <span>{t('foot.map')}</span>
          <span>{t('foot.app')}</span>
        </p>
        <ThemeToggle label={tShell('theme.label')}>
          <Icon name="sun" className="hidden size-5 dark:block" />
          <Icon name="moon" className="size-5 dark:hidden" />
        </ThemeToggle>
      </div>
    </footer>
  )
}
