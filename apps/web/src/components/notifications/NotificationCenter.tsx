'use client'

import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  getNotifications,
  markAllAsRead,
  markAsRead,
  type Inbox as InboxData,
} from '@/app/[locale]/(main)/notifications/actions'
import { Icon } from '@/components/icons/Icon'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// The bell is on every page, what it opens is not in their first load.
const Inbox = lazy(() => import(/* webpackChunkName: "notifications" */ './Inbox'))

export function NotificationCenter({
  triggerClassName,
  clubs,
}: {
  triggerClassName?: string
  clubs: { clubId: string; clubName: string }[]
}) {
  const [inbox, setInbox] = useState<InboxData | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const t = useTranslations('Notifications')

  useEffect(() => {
    // Without a network it keeps what it has.
    const load = () => getNotifications().then(setInbox, () => {})
    void load()
    const interval = setInterval(load, 30000)
    return () => clearInterval(interval)
  }, [])

  /** One, or all without an id. */
  const read = (id?: string) => {
    void (id ? markAsRead(id) : markAllAsRead()).catch(() => {})
    setInbox(
      (i) =>
        i && {
          ...i,
          unread: id ? Math.max(0, i.unread - 1) : 0,
          items: i.items.map((n) => (!id || n.id === id ? { ...n, read: true } : n)),
        },
    )
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn('relative', triggerClassName)}>
          <Icon name="bell" className="h-5 w-5" />
          {!!inbox?.unread && (
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />
          )}
          <span className="sr-only">{t('title')}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t('title')}
        align="end"
        // Under the bar, whose white would hide its corners.
        sideOffset={18}
        collisionPadding={12}
        className="w-96 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-panel border-0 p-0"
      >
        <Suspense fallback={<p className="p-5">{t('title')}</p>}>
          {inbox && (
            <Inbox
              inbox={inbox}
              clubs={clubs}
              onRead={read}
              onReadAll={() => read()}
              onClose={() => setIsOpen(false)}
            />
          )}
        </Suspense>
      </PopoverContent>
    </Popover>
  )
}
