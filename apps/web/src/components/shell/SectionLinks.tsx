'use client'

import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { RUBBER_SLOT, RubberTrack } from '@/components/rubber/Rubber'
import { Link, usePathname } from '@/i18n/routing'
import { NAV, activeTab, type SectionId } from '@/lib/nav'

/** The five main places as links: the header's row, and the bar at a phone's lower edge. */
export function SectionLinks({
  icons,
  className,
}: {
  /** Each section's icon, drawn by the server so the icons stay out of the bundle. */
  icons?: Record<SectionId, ReactNode>
  className?: string
}) {
  const t = useTranslations('Shell')
  const current = activeTab(usePathname() ?? '/')?.section.id
  return NAV.map((s) => (
    <Link
      key={s.id}
      href={s.tabs[0].href}
      aria-current={s.id === current ? 'page' : undefined}
      className={className ? `${RUBBER_SLOT} ${className}` : RUBBER_SLOT}
    >
      {icons?.[s.id]}
      {t(`sections.${s.id}`)}
    </Link>
  ))
}

/**
 * The five places at a phone's lower edge. A page with a stage of its own (`data-detail`) or a dock
 * takes its room (styles/layout.css).
 */
export function BottomNav({ icons }: { icons: Record<SectionId, ReactNode> }) {
  const t = useTranslations('Shell')
  return (
    <RubberTrack as="nav" aria-label={t('sectionsLabel')} touch="x" className="bottom-nav">
      <SectionLinks icons={icons} />
    </RubberTrack>
  )
}
