const pad = (n: number, width: number) => String(n).padStart(width, '0')

/**
 * Three fields as `YYYY-MM-DD`; null when all are empty, undefined when they are no day there was
 * (a part is missing, 30 February, tomorrow).
 */
export function birthdayOf(
  day: string,
  month: string,
  year: string,
  now = new Date(),
): string | null | undefined {
  const parts = [year, month, day].map((p) => p.trim())
  if (parts.every((p) => p === '')) return null
  if (!/^\d{4}$/.test(parts[0]!) || !parts.slice(1).every((p) => /^\d{1,2}$/.test(p)))
    return undefined
  const [y, m, d] = parts.map(Number) as [number, number, number]
  const date = new Date(Date.UTC(y, m - 1, d))
  const real = date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  return real && y >= 1900 && date <= now ? `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}` : undefined
}
