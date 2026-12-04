import templatesJson from '../../../config/sms-templates.vi.json'
import { clip, GSM7_SINGLE, isGsm7Safe, smsSegments, toSmsText } from './text'
import { formatSmsTime } from './time'

/*
 * SMS templates (ADR 0030) live in config/sms-templates.vi.json: message templates, kept
 * out of code (ADR 0013). A template is keyed by its message key; each param has a maximum
 * length, so every rendered message fits one GSM-7 segment.
 */

export type SmsTemplate = { text: string; params: Readonly<Record<string, number>> }
export type SmsTemplateSet = { maxLength: number; templates: Readonly<Record<string, SmsTemplate>> }

const PLACEHOLDER = /\{(\w+)\}/g

/** Placeholder names in a template text, in order, without repeats. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))]
}

/** Checks a template set; throws with the template key on the first problem. */
export function parseSmsTemplates(raw: unknown): SmsTemplateSet {
  const r = raw as { maxLength?: unknown; templates?: unknown }
  const maxLength = r?.maxLength
  if (typeof maxLength !== 'number' || !Number.isInteger(maxLength) || maxLength < 1) {
    throw new Error('sms-templates: maxLength must be a positive integer')
  }
  if (maxLength > GSM7_SINGLE) throw new Error('sms-templates: maxLength exceeds one segment')
  if (!r.templates || typeof r.templates !== 'object') {
    throw new Error('sms-templates: templates must be an object')
  }
  const templates: Record<string, SmsTemplate> = {}
  for (const [key, value] of Object.entries(r.templates as Record<string, unknown>)) {
    const t = value as { text?: unknown; params?: unknown }
    if (typeof t?.text !== 'string' || !t.text) throw new Error(`sms-templates: ${key}: no text`)
    const params = (t.params ?? {}) as Record<string, unknown>
    const named = placeholders(t.text)
    for (const p of named) {
      const max = params[p]
      if (typeof max !== 'number' || !Number.isInteger(max) || max < 1) {
        throw new Error(`sms-templates: ${key}: param ${p} needs a positive maximum length`)
      }
    }
    for (const p of Object.keys(params)) {
      if (!named.includes(p)) throw new Error(`sms-templates: ${key}: unused param ${p}`)
    }
    const literal = t.text.replace(PLACEHOLDER, '')
    if (!isGsm7Safe(literal)) throw new Error(`sms-templates: ${key}: text is not plain GSM-7`)
    templates[key] = { text: t.text, params: params as Record<string, number> }
  }
  return { maxLength, templates }
}

export const SMS_TEMPLATES: SmsTemplateSet = parseSmsTemplates(templatesJson)

export type SmsRender =
  | { ok: true; text: string; segments: number }
  | { ok: false; code: 'template_not_configured' | 'missing_param' | 'too_long' }

/** One param as SMS text: instants (`*At`) as local time, everything else folded to GSM-7. */
export function smsParamValue(name: string, value: string | number): string {
  if (name.endsWith('At') && typeof value === 'string') {
    const t = Date.parse(value)
    if (!Number.isNaN(t)) return formatSmsTime(new Date(t))
  }
  return toSmsText(String(value))
}

/** Renders the template for a message key with its params, each cut to its maximum length. */
export function renderSms(
  key: string,
  params: Readonly<Record<string, string | number>>,
  set: SmsTemplateSet = SMS_TEMPLATES,
): SmsRender {
  const t = Object.hasOwn(set.templates, key) ? set.templates[key] : undefined
  if (!t) return { ok: false, code: 'template_not_configured' }
  let missing = false
  const text = t.text.replace(PLACEHOLDER, (_, name: string) => {
    const v = params[name]
    if (v === undefined || v === null) {
      missing = true
      return ''
    }
    return clip(smsParamValue(name, v), t.params[name]!)
  })
  if (missing) return { ok: false, code: 'missing_param' }
  const final = text.replace(/\s+/g, ' ').trim()
  if (final.length > set.maxLength) return { ok: false, code: 'too_long' }
  return { ok: true, text: final, segments: smsSegments(final) }
}

/** Keys that have an SMS template (the critical notification keys and the claim code). */
export function smsTemplateKeys(set: SmsTemplateSet = SMS_TEMPLATES): string[] {
  return Object.keys(set.templates)
}
