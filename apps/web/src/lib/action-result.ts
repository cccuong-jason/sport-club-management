import type { Messages } from 'next-intl'

/** A key under `Actions` in the messages files. Server code returns codes, never sentences. */
export type ActionCode = keyof Messages['Actions']

/** ICU values for the message. `amount`-like keys (see `messageValues`) are integer VND. */
export type ActionValues = Record<string, string | number>

export type ActionResult = { success: boolean; code: ActionCode; values?: ActionValues }

/** A key under `Notifications.messages`; stored with the notification and rendered per reader. */
export type NotificationKey = keyof Messages['Notifications']['messages']
