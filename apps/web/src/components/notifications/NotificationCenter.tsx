'use client'

import { Icon } from '@/components/icons/Icon'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import {
  getNotifications,
  markAsRead,
  markAllAsRead,
  type NotificationItem,
} from '@/app/[locale]/(main)/notifications/actions'
import { cn } from '@/lib/utils'
import { Link } from '@/i18n/routing'
import { formatRelative } from '@/lib/format'
import { messageValues } from '@/lib/message-values'
import type { NotificationKey } from '@/lib/action-result'

// Seldom seen, so not in every page's first load.
const EmptyState = lazy(() =>
  import('@/components/layout/EmptyState').then((m) => ({ default: m.EmptyState })),
)

export function NotificationCenter({ triggerClassName }: { triggerClassName?: string } = {}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const t = useTranslations('Notifications')
  const tEmpty = useTranslations('States.empty')
  const locale = useLocale()

  /** Stored keys from an older release fall back to a generic line. */
  const text = (n: NotificationItem) => {
    const key = `messages.${n.messageKey}` as `messages.${NotificationKey}`
    return t.has(key) ? t(key, messageValues(n.params, locale)) : t('messages.legacy')
  }

  const fetchNotifications = async () => {
    const data = await getNotifications()
    setNotifications(data.items)
    setUnreadCount(data.unread)
  }

  useEffect(() => {
    fetchNotifications()
    // Poll every 30 seconds
    const interval = setInterval(fetchNotifications, 30000)
    return () => clearInterval(interval)
  }, [])

  const handleMarkRead = async (id: string) => {
    await markAsRead(id)
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
    setUnreadCount((prev) => Math.max(0, prev - 1))
  }

  const handleMarkAllRead = async () => {
    await markAllAsRead()
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
    setUnreadCount(0)
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button type="button" className={cn('relative', triggerClassName)}>
          <Icon name="bell" className="h-5 w-5" />
          {unreadCount > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 bg-danger" />}
          <span className="sr-only">{t('title')}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end">
        <div className="flex items-center justify-between p-4 border-b">
          <h4 className="font-semibold leading-none">{t('title')}</h4>
          {unreadCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto px-2 text-xs"
              onClick={handleMarkAllRead}
            >
              {t('markAllRead')}
            </Button>
          )}
        </div>
        <div className="max-h-[300px] overflow-y-auto">
          {notifications.length === 0 ? (
            // No button: this app has no switch for notifications yet.
            <Suspense fallback={<p className="p-5">{tEmpty('news')}</p>}>
              <EmptyState size="small" heading="p" state="news" title={tEmpty('news')} />
            </Suspense>
          ) : (
            <div className="grid gap-1">
              {notifications.map((notification) => (
                <div
                  key={notification.id}
                  className={cn(
                    'flex flex-col gap-1 p-4 transition-colors hover:bg-muted/50',
                    !notification.read && 'bg-muted/20 border-l-2 border-action',
                  )}
                  onClick={() => !notification.read && handleMarkRead(notification.id)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium leading-none">
                      {notification.link ? (
                        <Link
                          href={notification.link}
                          className="hover:underline"
                          onClick={() => setIsOpen(false)}
                        >
                          {text(notification)}
                        </Link>
                      ) : (
                        text(notification)
                      )}
                    </p>
                    {!notification.read && <span className="flex h-2 w-2 bg-action shrink-0" />}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatRelative(notification.createdAt, locale)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
