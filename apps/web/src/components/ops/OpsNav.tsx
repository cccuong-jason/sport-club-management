'use client'

import { useTranslations } from 'next-intl'
import { Link, usePathname } from '@/i18n/routing'

const ITEMS = [
  ['overview', '/ops'],
  ['sources', '/ops/sources'],
  ['runs', '/ops/runs'],
  ['frontier', '/ops/frontier'],
  ['cells', '/ops/cells'],
  ['reviews', '/ops/reviews'],
  ['verification', '/ops/verification'],
  ['accuracy', '/ops/accuracy'],
  ['config', '/ops/config'],
  ['secrets', '/ops/secrets'],
  ['audit', '/ops/audit'],
] as const

/** The portal's sections; scrolls sideways on phones. */
export function OpsNav() {
  const t = useTranslations('Ops.nav')
  const path = usePathname()
  return (
    <nav aria-label={t('label')} className="-mx-4 overflow-x-auto px-4">
      <ul className="flex min-w-max gap-1 border-b">
        {ITEMS.map(([key, href]) => {
          const active = href === '/ops' ? path === '/ops' : path.startsWith(href)
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                // Plain strings, not cn(): the classes never conflict, and this keeps
                // tailwind-merge out of the layout chunk (it would reshape shared chunks).
                className={`inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium transition-colors ${
                  active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(key)}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
