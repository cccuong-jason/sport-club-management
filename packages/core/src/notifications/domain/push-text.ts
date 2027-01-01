import type { DeviceLocale } from '@scm/contract'
import { IntlMessageFormat } from 'intl-messageformat'
import enJson from '../../../config/push-messages.en.json'
import viJson from '../../../config/push-messages.vi.json'
import { hasContact } from '../../domain/visitor'
import { formatSmsTime } from '../../sms/domain/time'
import type { NotificationParams } from './types'

/*
 * The finished text of a push to the mobile app (ADR 0082). The phone shows it on a locked
 * screen, so these are texts of their own (config/push-messages.*.json): no amounts, payment
 * references, contacts or names of other players.
 */

export type PushText = { title: string; body: string }

const CATALOGS: Record<DeviceLocale, Readonly<Record<string, PushText>>> = {
  vi: viJson.messages,
  en: enJson.messages,
}

/** Names people typed: one that holds a phone number or a link is not shown. */
const NAMES = ['opponent', 'venue', 'place'] as const
const INSTANTS = ['startsAt', 'confirmBy', 'depositDueAt'] as const
const MAX_NAME = 60

/** The only params that can reach a text. */
export const LOCK_SCREEN_PARAMS: readonly string[] = [
  ...NAMES,
  ...INSTANTS,
  'absentSide',
  'category',
  'count',
  'labelKey',
  'ourScore',
  'theirScore',
  'time',
  'to',
]

/** Shown when a message has no text of its own, or one that may not be shown. */
const FALLBACK = 'other'

const clip = (s: string) => (s.length <= MAX_NAME ? s : `${s.slice(0, MAX_NAME - 1).trimEnd()}…`)

function textValues(params: NotificationParams): Record<string, string | number> | null {
  const out: Record<string, string | number> = {}
  for (const name of LOCK_SCREEN_PARAMS) {
    const v = params[name]
    if (v === undefined || v === null) continue
    if ((NAMES as readonly string[]).includes(name) && typeof v === 'string') {
      if (hasContact(v)) return null
      out[name] = clip(v.replace(/\s+/g, ' ').trim())
    } else if ((INSTANTS as readonly string[]).includes(name)) {
      const at = new Date(v)
      if (Number.isNaN(at.getTime())) return null
      out[name] = formatSmsTime(at)
    } else out[name] = v
  }
  return out
}

const format = (text: string, locale: DeviceLocale, values: Record<string, string | number>) =>
  String(new IntlMessageFormat(text, locale).format(values))

/** Title and body for one device. Never fails: a message it cannot write becomes the neutral one. */
export function renderPushText(
  messageKey: string,
  params: NotificationParams,
  locale: DeviceLocale,
): PushText {
  const catalog = CATALOGS[locale]
  const text = Object.hasOwn(catalog, messageKey) ? catalog[messageKey] : undefined
  const values = text && textValues(params)
  if (text && values) {
    try {
      return {
        title: format(text.title, locale, values),
        body: format(text.body, locale, values),
      }
    } catch {
      // A param the text needs is missing.
    }
  }
  return catalog[FALLBACK]!
}
