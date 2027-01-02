import { getLocale, getTranslations } from 'next-intl/server'
import { routing } from '@/i18n/locales'

/** The two languages as one block; `query` keeps what was chosen. */
export async function Languages({ query = '' }: { query?: string }) {
  const [tLanguage, locale] = await Promise.all([getTranslations('Shell.language'), getLocale()])
  return (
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
}
