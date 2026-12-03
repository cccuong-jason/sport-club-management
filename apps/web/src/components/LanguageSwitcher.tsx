'use client'

import { useLocale, useTranslations } from 'next-intl'
import { usePathname, useRouter } from '@/i18n/routing'
import { cn } from '@/lib/utils'

const LOCALES = [
  { code: 'vi', short: 'VI' },
  { code: 'en', short: 'EN' },
] as const

/** Two plain buttons: no dropdown runtime on public pages. */
export function LanguageSwitcher() {
  const locale = useLocale()
  const t = useTranslations('Shell.language')
  const router = useRouter()
  const pathname = usePathname()
  return (
    <div
      className="flex items-center rounded-md border text-xs"
      role="group"
      aria-label={t('label')}
    >
      {LOCALES.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          aria-pressed={locale === l.code}
          onClick={() => router.replace(pathname, { locale: l.code })}
          className={cn(
            'min-h-9 min-w-9 px-2',
            locale === l.code
              ? 'font-bold text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {l.short}
          <span className="sr-only"> {t(l.code)}</span>
        </button>
      ))}
    </div>
  )
}
