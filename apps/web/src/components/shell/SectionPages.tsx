'use client'

import { useTranslations } from 'next-intl'
import { PageList } from '@/components/layout/PageList'
import { usePathname } from '@/i18n/routing'
import { activeTab, visibleTabs } from '@/lib/nav'

/**
 * The other pages of the section, at the end of its `hub`, or of each of its pages when it has none
 * (the map). Not on a page about one thing. The team page lists its own, beside its panels.
 */
export function SectionPages({ viewer }: { viewer: { hasClub: boolean; isAdmin: boolean } }) {
  const t = useTranslations('Shell')
  const pathname = usePathname() ?? '/'
  const current = activeTab(pathname)
  if (!current || current.tab.href !== pathname) return null
  const { id: section, hub } = current.section
  if (section === 'teams' || (hub && hub !== pathname)) return null
  const others = visibleTabs(current.section, viewer).filter((tab) => tab !== current.tab)
  return (
    <PageList
      title={t('morePages')}
      pages={others.map(({ id, href }) => ({ id, href, label: t(`tabs.${id}`) }))}
    />
  )
}
