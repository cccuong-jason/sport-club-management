const pad = (n: number, width: number) => String(n).padStart(width, '0')
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

/** `YYYY-MM-DD` as it is written in the field: `dd/mm/yyyy`, in both languages. */
export const birthdayText = (iso: string | null) => iso?.replace(ISO, '$3/$2/$1') ?? ''

/**
 * What the field shows while somebody types: the slashes come by themselves, so a number pad is
 * enough. Nothing is added while they delete. A browser fills in `YYYY-MM-DD`.
 */
export function typedBirthday(next: string, before: string): string {
  if (ISO.test(next)) return birthdayText(next)
  if (next.length <= before.length) return next
  const text = next.replace(/[\s.-]+/g, '/').replace(/\/{2,}/g, '/')
  if (/^\d{3,8}$/.test(text))
    return [text.slice(0, 2), text.slice(2, 4), text.slice(4)].filter(Boolean).join('/')
  return /^(\d{2}|\d{1,2}\/\d{2})$/.test(text) ? `${text}/` : text
}

/**
 * The field as `YYYY-MM-DD`; null when it is empty, undefined when it is no day there was (a part is
 * missing, 30 February, tomorrow).
 */
export function birthdayFrom(text: string, now = new Date()): string | null | undefined {
  const typed = text.trim()
  if (typed === '') return null
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(typed)
  if (!parts) return undefined
  const [d, m, y] = parts.slice(1).map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  const real = date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  return real && y >= 1900 && date <= now ? `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}` : undefined
}
