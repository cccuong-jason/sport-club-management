'use client'

import { Check } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { RefObject } from 'react'
import { Link } from '@/i18n/routing'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { NAV, visibleTabs, type TabId } from '@/lib/nav'

/**
 * The section menus below 1024px, in a left sheet. Loaded on first open (next/dynamic), so
 * the dialog runtime stays out of every page's first load.
 */
export function MobileNav({
  open,
  onOpenChange,
  viewer,
  currentTab,
  returnFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  viewer: { hasClub: boolean; isAdmin: boolean }
  currentTab: TabId | null
  returnFocus: RefObject<HTMLButtonElement | null>
}) {
  const t = useTranslations('Shell')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          returnFocus.current?.focus()
        }}
        className="w-[min(20rem,85vw)] overflow-y-auto border-stadium-border bg-stadium p-0 text-stadium-foreground [&>button]:text-stadium-foreground"
      >
        <SheetTitle className="px-4 pb-2 pt-4 text-base text-stadium-foreground">
          {t('menu')}
        </SheetTitle>
        <nav aria-label={t('sectionsLabel')} className="pb-6">
          {NAV.map((s) => (
            <div key={s.id} className="border-t border-stadium-border px-2 py-2">
              <p className="px-2 py-1 text-xs font-semibold uppercase tracking-[0.08em] text-stadium-muted">
                {t(`sections.${s.id}`)}
              </p>
              <ul>
                {visibleTabs(s, viewer).map((tab) => (
                  <li key={tab.id}>
                    <Link
                      href={tab.href}
                      onClick={() => onOpenChange(false)}
                      aria-current={currentTab === tab.id ? 'page' : undefined}
                      className="flex min-h-11 items-center justify-between rounded-md px-2 text-sm text-stadium-muted hover:bg-stadium-raised hover:text-stadium-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action aria-[current=page]:font-bold aria-[current=page]:text-stadium-foreground"
                    >
                      {t(`tabs.${tab.id}`)}
                      {currentTab === tab.id && (
                        <Check className="size-4 text-action" aria-hidden />
                      )}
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
