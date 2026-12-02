'use client'

import { useLocale } from 'next-intl'
import { usePathname, useRouter } from '@/i18n/routing'
import { cn } from '@/lib/utils'

const LOCALES = [
  { code: 'vi', short: 'VI', label: 'Tiếng Việt' },
  { code: 'en', short: 'EN', label: 'English' },
] as const

/** Two plain buttons: no dropdown runtime on public pages. */
export function LanguageSwitcher() {
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  return (
    <div className="flex items-center rounded-md border text-xs" role="group" aria-label="Ngôn ngữ">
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
          <span className="sr-only"> {l.label}</span>
        </button>
      ))}
    </div>
  )
}
