'use client'

import { useTranslations } from 'next-intl'
import { Link, usePathname } from '@/i18n/routing'
import { activeTab, visibleTabs } from '@/lib/nav'

/**
 * The other pages of the section, in a panel at the end of each of its pages: a team's events, fund and
 * so on, the player's information and account, the venues. Not on a page about one thing.
 */
export function SectionPages({ viewer }: { viewer: { hasClub: boolean; isAdmin: boolean } }) {
  const t = useTranslations('Shell')
  const pathname = usePathname() ?? '/'
  const current = activeTab(pathname)
  if (!current || current.tab.href !== pathname) return null
  const others = visibleTabs(current.section, viewer).filter((tab) => tab !== current.tab)
  if (others.length === 0) return null
  return (
    <nav aria-labelledby="section-pages" className="panel section-pages">
      <h2 id="section-pages" className="panel-title">
        {t('morePages')}
      </h2>
      <ul>
        {others.map((tab) => (
          <li key={tab.id}>
            <Link href={tab.href} className="btn btn-secondary btn-small">
              {t(`tabs.${tab.id}`)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
