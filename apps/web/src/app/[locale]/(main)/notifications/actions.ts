'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationView,
} from '@scm/core'
import { getDb } from '@/lib/server/db'
import { openNotification } from '@/lib/server/open-notification'
import { getSession, requireSession } from '@/lib/server/session'
import { pushPublicKey } from '@/lib/server/web-push'

export type NotificationItem = Omit<NotificationView, 'readAt' | 'createdAt'> & {
  read: boolean
  createdAt: string
}
export type Inbox = {
  items: NotificationItem[]
  unread: number
  /** What a browser needs to subscribe to push; null when the server has no keys. */
  pushKey: string | null
}

/** The caller's own notifications and those of every club they are in (ADR 0086). Never anyone else's. */
export async function getNotifications(): Promise<Inbox> {
  const session = await getSession()
  if (!session) return { items: [], unread: 0, pushKey: null }
  const user = { userId: session.userId }
  const { items, unread } = await listMyNotifications(await getDb(), user, { limit: 30 })
  return {
    unread,
    pushKey: pushPublicKey(),
    items: items.map(({ readAt, createdAt, ...n }) => ({
      ...n,
      read: readAt !== null,
      createdAt: createdAt.toISOString(),
    })),
  }
}

export async function markAsRead(id: string) {
  const session = await getSession()
  if (!session) return
  await markNotificationRead(await getDb(), { userId: session.userId }, id).catch(() => undefined)
}

export async function markAllAsRead() {
  const session = await getSession()
  if (!session) return
  await markAllNotificationsRead(await getDb(), { userId: session.userId })
}

/** Opens the page of the club a notification is about, which may be another than the active one. */
export async function openNotificationAction(id: string) {
  const path = await openNotification(await requireSession(), id)
  revalidatePath('/', 'layout')
  redirect(path)
}
