'use server'

import {
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationView,
} from '@scm/core'
import { getDb } from '@/lib/server/db'
import { getSession } from '@/lib/server/session'

export type NotificationItem = Omit<NotificationView, 'readAt' | 'createdAt'> & {
  read: boolean
  createdAt: string
}

/** The caller's notifications in the active club. Never anyone else's. */
export async function getNotifications(): Promise<{ items: NotificationItem[]; unread: number }> {
  const session = await getSession()
  if (!session?.ctx) return { items: [], unread: 0 }
  const { items, unread } = await listMyNotifications(await getDb(), session.ctx, { limit: 30 })
  return {
    unread,
    items: items.map(({ readAt, createdAt, ...n }) => ({
      ...n,
      read: readAt !== null,
      createdAt: createdAt.toISOString(),
    })),
  }
}

export async function markAsRead(id: string) {
  const session = await getSession()
  if (!session?.ctx) return
  await markNotificationRead(await getDb(), session.ctx, id).catch(() => undefined)
}

export async function markAllAsRead() {
  const session = await getSession()
  if (!session?.ctx) return
  await markAllNotificationsRead(await getDb(), session.ctx)
}
