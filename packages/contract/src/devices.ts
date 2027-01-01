import { z } from 'zod'
import { Id } from './common'

/* Installed apps that get push messages (ADR 0082). */

export const DevicePlatform = z.enum(['android', 'ios'])
export type DevicePlatform = z.infer<typeof DevicePlatform>

/** Languages a push text can be written in (the locales of the product). */
export const DeviceLocale = z.enum(['vi', 'en'])
export type DeviceLocale = z.infer<typeof DeviceLocale>

/** An installed app (ADR 0082). The token is the one Firebase Cloud Messaging gave it. */
export const DeviceInput = z.object({
  platform: DevicePlatform,
  token: z
    .string()
    .min(20)
    .max(1024)
    .regex(/^[A-Za-z0-9_:.-]+$/, 'Invalid device token'),
  /** The language of the texts this device gets. */
  locale: DeviceLocale,
})
export type DeviceInput = z.infer<typeof DeviceInput>

/** A registered device. The token is never sent back. */
export const DeviceView = z.object({
  id: Id,
  platform: DevicePlatform,
  locale: DeviceLocale,
  createdAt: z.iso.datetime({ offset: true }),
})
export type DeviceView = z.infer<typeof DeviceView>
