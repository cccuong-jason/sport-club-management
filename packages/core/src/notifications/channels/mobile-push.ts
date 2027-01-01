import type { DeviceLocale, DevicePlatform, MobilePushData } from '@scm/contract'
import { pushTtlSeconds, pushUrgency } from '../domain/channel-policy'
import { PUSH_PLATFORMS } from '../domain/devices'
import { renderPushText } from '../domain/push-text'
import type { FcmClient } from './fcm'
import type { ChannelResult, NotificationChannel, OutboundNotification } from './types'
import { fanoutResult, type PushFanout } from './web-push'

/** An installed app to send to. The token never leaves the server. */
export type DeviceTarget = {
  id: string
  platform: DevicePlatform
  token: string
  locale: DeviceLocale
}

/** The Android notification channel the app creates; people can mute it in the phone's settings. */
export const ANDROID_CHANNEL_ID = 'games'

/** The strings next to the text: what was said, and what to open. */
export function mobilePushData(
  m: Pick<OutboundNotification, 'messageKey' | 'notificationId' | 'params' | 'clubId'>,
): MobilePushData {
  const gameId = m.params.gameId
  return {
    type: m.messageKey,
    notificationId: m.notificationId,
    ...(typeof gameId === 'string' ? { gameId } : {}),
    ...(m.clubId ? { clubId: m.clubId } : {}),
  }
}

/** Sends one message to each device, in the device's language. Never throws. */
export async function pushToDevices(
  client: FcmClient,
  devices: readonly DeviceTarget[],
  message: Pick<OutboundNotification, 'messageKey' | 'notificationId' | 'params' | 'clubId'>,
  options: { ttlSeconds: number; high: boolean },
): Promise<PushFanout> {
  const out: PushFanout = { delivered: [], gone: [], failures: [], misconfigured: false }
  const data = mobilePushData(message)
  await Promise.all(
    devices.map(async (d) => {
      if (!PUSH_PLATFORMS.includes(d.platform)) {
        out.failures.push({ ok: false, code: 'channel_not_configured' })
        return
      }
      const r = await client.send({
        token: d.token,
        notification: renderPushText(message.messageKey, message.params, d.locale),
        data,
        android: {
          priority: options.high ? 'HIGH' : 'NORMAL',
          ttl: `${options.ttlSeconds}s`,
          // A repeat of one notification replaces the first on the screen.
          notification: { channel_id: ANDROID_CHANNEL_ID, tag: message.notificationId },
        },
      })
      if (r.ok) out.delivered.push(d.id)
      else if ('gone' in r) out.gone.push(d.id)
      else out.failures.push(r)
    }),
  )
  return out
}

/**
 * Push to the mobile app (ADR 0082), through FCM. Like web push: success on any device is a
 * success, and urgency and TTL follow the message's criticality and expiry.
 */
export function mobilePushChannel(
  client: FcmClient,
  clock: () => Date = () => new Date(),
): NotificationChannel {
  return {
    kind: 'mobile_push',
    configured: client.configured,
    async send(msg: OutboundNotification): Promise<ChannelResult> {
      if (!client.configured) return { ok: false, code: 'channel_not_configured' }
      if (msg.recipient.devices.length === 0) return { ok: false, code: 'no_address' }
      return fanoutResult(
        await pushToDevices(client, msg.recipient.devices, msg, {
          ttlSeconds: pushTtlSeconds(msg.expiresAt, clock(), msg.criticality),
          high: pushUrgency(msg.criticality, msg.timeCritical) === 'high',
        }),
      )
    },
  }
}
