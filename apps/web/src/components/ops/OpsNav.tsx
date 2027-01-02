'use client'

import { useTranslations } from 'next-intl'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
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
      <RubberTrack as="ul" className="rubber-bar mb-2 flex w-max gap-1">
        {ITEMS.map(([key, href]) => {
          const active = href === '/ops' ? path === '/ops' : path.startsWith(href)
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`${RUBBER_SLOT} inline-flex items-center px-3`}
              >
                {t(key)}
              </Link>
            </li>
          )
        })}
      </RubberTrack>
    </nav>
  )
}
