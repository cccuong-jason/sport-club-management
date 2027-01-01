'use client'

import '@/styles/notifications.css'
import { useLocale, useTranslations } from 'next-intl'
import { startTransition } from 'react'
import {
  openNotificationAction,
  type Inbox as InboxData,
  type NotificationItem,
} from '@/app/[locale]/(main)/notifications/actions'
import { EmptyState } from '@/components/layout/EmptyState'
import { Link } from '@/i18n/routing'
import type { NotificationKey } from '@/lib/action-result'
import { formatRelative } from '@/lib/format'
import { messageValues } from '@/lib/message-values'
import { usePush } from './use-push'
import { usePushHelp } from './use-push-help'

/**
 * What the bell opens, loaded with the first tap: the person's notifications, from every club and from games
 * (ADR 0086). A row opens its game or its club's page. Without any: the way to turn on push (ADR 0088).
 */
export default function Inbox({
  inbox,
  clubs,
  onRead,
  onReadAll,
  onClose,
}: {
  inbox: InboxData
  clubs: { clubId: string; clubName: string }[]
  onRead: (id: string) => void
  onReadAll: () => void
  onClose: () => void
}) {
  const t = useTranslations('Notifications')
  const locale = useLocale()
  const { items, unread, pushKey } = inbox

  /** Stored keys from an older release fall back to a generic line. */
  const text = (n: NotificationItem) => {
    const key = `messages.${n.messageKey}` as `messages.${NotificationKey}`
    return t.has(key) ? t(key, messageValues(n.params, locale)) : t('messages.legacy')
  }
  /** The club is named only to somebody who is in several. */
  const clubOf = (n: NotificationItem) =>
    clubs.length > 1 ? clubs.find((c) => c.clubId === n.clubId)?.clubName : undefined

  return (
    <div className="inbox">
      <div className="inbox-head">
        <h2>{t('title')}</h2>
        {unread > 0 && (
          <button type="button" className="inbox-all" onClick={onReadAll}>
            {t('markAllRead')}
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <Nothing pushKey={pushKey} />
      ) : (
        <ul>
          {items.map((n) => {
            const words = (
              <>
                <span className="inbox-text">
                  {!n.read && <span className="sr-only">{t('unread')} </span>}
                  {text(n)}
                </span>
                <span className="inbox-when">
                  {[clubOf(n), formatRelative(n.createdAt, locale)].filter(Boolean).join(', ')}
                </span>
              </>
            )
            const row = { className: 'inbox-row', 'data-unread': n.read ? undefined : '' }
            const href = n.gameId ? `/games/${n.gameId}` : n.link
            return (
              <li key={n.id}>
                {href ? (
                  <Link
                    {...row}
                    href={href}
                    prefetch={false}
                    onClick={() => {
                      if (!n.read) onRead(n.id)
                      onClose()
                    }}
                  >
                    {words}
                  </Link>
                ) : (
                  <button
                    {...row}
                    type="button"
                    onClick={() => {
                      if (!n.clubId) return onRead(n.id)
                      onClose()
                      startTransition(() => openNotificationAction(n.id))
                    }}
                  >
                    {words}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function Nothing({ pushKey }: { pushKey: string | null }) {
  const t = useTranslations('States.empty')
  return (
    <EmptyState size="small" heading="p" state="news" title={t('news')}>
      {pushKey && <TurnOn pushKey={pushKey} />}
    </EmptyState>
  )
}

/** The button while push is off, and why there is none when it cannot be turned on. */
function TurnOn({ pushKey }: { pushKey: string }) {
  const t = useTranslations('Notifications.push')
  const { state, busy, failed, turnOn } = usePush(pushKey)
  const help = usePushHelp(state)
  return (
    <>
      {state === 'off' && (
        <button type="button" className="state-btn" aria-disabled={busy} onClick={turnOn}>
          {t('turnOn')}
        </button>
      )}
      <p role="status" className="inbox-say">
        {failed ? t('failed') : state === 'on' ? t('on') : help}
      </p>
    </>
  )
}
