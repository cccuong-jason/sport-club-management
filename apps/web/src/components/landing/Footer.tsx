import { Icon } from '@/components/icons/Icon'
import { getLocale, getTranslations } from 'next-intl/server'
import { Wordmark } from '@/components/brand/Logo'
import { signUpHref } from '@/lib/finder'
import { ThemeToggle } from './ThemeToggle'

export async function Footer() {
  const [t, tShell, tBrand, locale] = await Promise.all([
    getTranslations('Landing'),
    getTranslations('Shell'),
    getTranslations('Brand'),
    getLocale(),
  ])
  return (
    <footer className="landing-foot">
      <Wordmark />
      <div>
        <p>
          {t('teams.body')}{' '}
          <a href={signUpHref(locale, '/onboarding')} className="landing-link">
            {t('teams.cta')}
          </a>
        </p>
        <p>{t('copyright', { brand: tBrand('name') })}</p>
        <ThemeToggle label={tShell('theme.label')}>
          <Icon name="sun" className="hidden size-5 dark:block" />
          <Icon name="moon" className="size-5 dark:hidden" />
        </ThemeToggle>
      </div>
    </footer>
  )
}
