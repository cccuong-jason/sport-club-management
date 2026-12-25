'use client'

import { Icon } from '@/components/icons/Icon'
import { useTranslations } from 'next-intl'
import type { ReactNode, RefObject } from 'react'
import { Link } from '@/i18n/routing'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { NAV, visibleTabs, type SectionId, type TabId } from '@/lib/nav'

/**
 * The section menus below 1024px, in a sheet from the right, under the menu button. Loaded on first open (next/dynamic), so
 * the dialog runtime stays out of every page's first load.
 */
export function MobileNav({
  open,
  onOpenChange,
  viewer,
  icons,
  currentTab,
  returnFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  viewer: { hasClub: boolean; isAdmin: boolean }
  icons: Record<SectionId, ReactNode>
  currentTab: TabId | null
  returnFocus: RefObject<HTMLButtonElement | null>
}) {
  const t = useTranslations('Shell')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          returnFocus.current?.focus()
        }}
        className="w-[min(20rem,85vw)] overflow-y-auto border-0 bg-stadium p-0 text-stadium-foreground [&>button]:text-stadium-foreground"
      >
        <SheetTitle className="px-4 pb-2 pt-5 text-[1.4375rem] font-semibold tracking-[-0.03em] text-stadium-foreground">
          {t('menu')}
        </SheetTitle>
        <nav aria-label={t('sectionsLabel')} className="pb-6">
          {NAV.map((s) => (
            <div key={s.id} className="px-2 py-2">
              <p className="flex items-center gap-[7px] px-2 py-1 text-sm text-muted-foreground">
                {icons[s.id]}
                {t(`sections.${s.id}`)}
              </p>
              <ul>
                {visibleTabs(s, viewer).map((tab) => (
                  <li key={tab.id}>
                    <Link
                      href={tab.href}
                      onClick={() => onOpenChange(false)}
                      aria-current={currentTab === tab.id ? 'page' : undefined}
                      className="flex min-h-11 items-center justify-between px-2 text-lg font-medium tracking-[-0.01em] hover:bg-stadium-raised focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=page]:font-bold"
                    >
                      {t(`tabs.${tab.id}`)}
                      {currentTab === tab.id && <Icon name="check" className="size-4" />}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  )
}
