import { formatVnd } from './money'

/** Values whose name is `amount` or ends in `Amount` are integer VND. */
const isMoney = (key: string) => key === 'amount' || key.endsWith('Amount')

/** Formats VND values for a message; everything else passes through. */
export function messageValues(
  values: Record<string, string | number> | undefined,
): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const [k, v] of Object.entries(values ?? {})) {
    out[k] = isMoney(k) && typeof v === 'number' ? formatVnd(v) : v
  }
  return out
}
