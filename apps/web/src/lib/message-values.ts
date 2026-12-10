import { formatDateTime } from './format'
import { formatVnd } from './money'

/**
 * Formats a message's values for the reader: `amount` / `*Amount` (integer VND) as
 * currency, `*At` (ISO 8601 instants) as a Vietnam-time date and time in the
 * reader's locale. Anything else, including an empty or malformed instant, passes through.
 */
export function messageValues(
  values: Record<string, string | number> | undefined,
  locale = 'vi',
): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(values ?? {})) {
    out[k] =
      typeof v === 'number' && (k === 'amount' || k.endsWith('Amount'))
        ? formatVnd(v)
        : typeof v === 'string' && k.endsWith('At') && v.includes('T') && !isNaN(Date.parse(v))
          ? formatDateTime(v, locale)
          : v
  }
  return out
}
