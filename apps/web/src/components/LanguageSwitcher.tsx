import { useLocale, useTranslations } from 'next-intl'
import { routing } from '@/i18n/locales'
import { cn } from '@/lib/utils'

/** Plain links to the landing page in each language: no client code on public pages. */
export function LanguageSwitcher() {
  const locale = useLocale()
  const t = useTranslations('Shell.language')
  return (
    <div className="flex items-center text-sm" role="group" aria-label={t('label')}>
      {routing.locales.map((l) => (
        <a
          key={l}
          href={`/${l}`}
          lang={l}
          hrefLang={l}
          aria-current={locale === l ? 'true' : undefined}
          className={cn(
            'topbar-icon uppercase',
            locale === l && 'font-bold underline decoration-2 underline-offset-[6px]',
          )}
        >
          {l}
          <span className="sr-only"> {t(l)}</span>
        </a>
      ))}
    </div>
  )
}
